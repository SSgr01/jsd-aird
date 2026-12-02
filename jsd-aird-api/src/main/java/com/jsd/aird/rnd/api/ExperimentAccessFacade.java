package com.jsd.aird.rnd.api;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/** Filters experiment links by the current actor's read scope. */
public interface ExperimentAccessFacade {
    Set<UUID> readableIds(Collection<UUID> experimentIds);
}
