package com.jsd.aird.shared.resource;

import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class PublicationDatabaseBudgetTest {
    private final CapacityProperties limits = CapacityProperties.defaults();

    @Test void publicationLimitsAreScopedAndRestoreOrdinaryHeavyLimits() {
        try (var job = OperationBudget.open(OperationBudget.Kind.HEAVY, 900000)) {
            assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(25000);
            try (var publication = OperationBudget.heavyDatabaseWrite(60000, 300000)) {
                assertThat(OperationBudget.sqlMillis(limits)).isEqualTo(60000);
                assertThat(OperationBudget.transactionMillis(limits)).isBetween(290000, 300000);
                try (var repository = OperationBudget.open(OperationBudget.Kind.HEAVY, 300000)) {
                    assertThat(OperationBudget.sqlMillis(limits)).isEqualTo(60000);
                }
            }
            assertThat(OperationBudget.sqlMillis(limits)).isEqualTo(20000);
            assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(25000);
        }
        assertThat(OperationBudget.active()).isFalse();
    }

    @Test void publicationCannotExtendTheJobDeadlineOrANestedDatabaseLimit() {
        try (var job = OperationBudget.open(OperationBudget.Kind.HEAVY, 10000);
             var publication = OperationBudget.heavyDatabaseWrite(60000, 300000)) {
            assertThat(OperationBudget.sqlMillis(limits)).isLessThanOrEqualTo(10000);
            assertThat(OperationBudget.transactionMillis(limits)).isLessThanOrEqualTo(10000);
        }
        try (var publication = OperationBudget.heavyDatabaseWrite(60000, 300000);
             var nested = OperationBudget.heavyDatabaseWrite(120000, 600000)) {
            assertThat(OperationBudget.sqlMillis(limits)).isEqualTo(60000);
            assertThat(OperationBudget.transactionMillis(limits)).isLessThanOrEqualTo(300000);
        }
    }

    @Test void ordinaryReadAndWriteRequestsKeepTheirExistingLimits() {
        for (var kind : new OperationBudget.Kind[]{OperationBudget.Kind.READ, OperationBudget.Kind.WRITE}) {
            try (var request = OperationBudget.open(kind, 300000);
                 var publication = OperationBudget.heavyDatabaseWrite(60000, 300000)) {
                assertThat(OperationBudget.sqlMillis(limits)).isEqualTo(
                        kind == OperationBudget.Kind.READ ? 5000 : 8000);
                assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(
                        kind == OperationBudget.Kind.READ ? 6000 : 10000);
            }
        }
    }

    @Test void asyncPropagationPreservesLimitsWithoutLeakingToTheCallingThread() throws Exception {
        java.util.concurrent.Callable<Integer> work;
        try (var publication = OperationBudget.heavyDatabaseWrite(60000, 300000)) {
            work = OperationBudget.propagate(() -> OperationBudget.sqlMillis(limits));
        }
        assertThat(work.call()).isEqualTo(60000);
        assertThat(OperationBudget.active()).isFalse();
    }

    @Test void invalidLimitsAreRejectedBeforeOpeningAScope() {
        assertThatIllegalArgumentException().isThrownBy(() -> OperationBudget.heavyDatabaseWrite(0, 1));
        assertThatIllegalArgumentException().isThrownBy(() -> OperationBudget.heavyDatabaseWrite(20, 10));
        assertThat(OperationBudget.active()).isFalse();
    }
}
