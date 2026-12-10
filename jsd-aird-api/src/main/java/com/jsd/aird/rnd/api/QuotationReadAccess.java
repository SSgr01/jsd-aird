package com.jsd.aird.rnd.api;

import com.jsd.aird.shared.security.Actor;
import java.util.UUID;

public interface QuotationReadAccess {
    boolean mayRead(Actor actor, UUID id);
}
