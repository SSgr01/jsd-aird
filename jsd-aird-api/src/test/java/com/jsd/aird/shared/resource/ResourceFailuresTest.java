package com.jsd.aird.shared.resource;

import static org.assertj.core.api.Assertions.assertThat;

import com.jsd.aird.shared.error.ApiErrorCode;
import java.net.SocketTimeoutException;
import java.sql.SQLException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.transaction.TransactionSystemException;

class ResourceFailuresTest {
    @Test
    void classifiesSocketTimeoutEvenWhenRollbackFails() {
        var driverFailure = new SQLException("JDBC I/O error", "08006", new SocketTimeoutException());
        var queryFailure = new DataAccessResourceFailureException("Query failed", driverFailure);
        var rollbackFailure = new TransactionSystemException("Rollback failed", new SQLException("Connection is closed"));
        rollbackFailure.initApplicationException(queryFailure);

        assertThat(ResourceFailures.code(queryFailure)).isEqualTo(ApiErrorCode.OPERATION_TIMEOUT);
        assertThat(ResourceFailures.code(rollbackFailure)).isEqualTo(ApiErrorCode.OPERATION_TIMEOUT);
    }
}
