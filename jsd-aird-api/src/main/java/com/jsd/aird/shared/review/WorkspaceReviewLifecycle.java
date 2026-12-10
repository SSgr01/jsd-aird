package com.jsd.aird.shared.review;

import java.util.UUID;

/** Business effects that must commit in the same transaction as a review transition. */
public interface WorkspaceReviewLifecycle {
    String resourceType();
    void onSubmit(UUID resourceId);
    default void onReject(UUID resourceId) { }
}
