package com.jsd.aird.shared.observability;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/** Open on the recall worker before Spring starts its transaction. No SQL or request data is retained. */
public final class QueryPhases implements AutoCloseable {
    private static final ThreadLocal<QueryPhases> CURRENT = new ThreadLocal<>();
    private final QueryPhases previous;
    private long acquireNanos;
    private long executeNanos;
    private long readNanos;

    private QueryPhases() {
        previous = CURRENT.get();
        CURRENT.set(this);
    }

    public static QueryPhases open() { return new QueryPhases(); }
    public static QueryPhases current() { return CURRENT.get(); }
    public void acquired(long nanos) { acquireNanos += nanos; }
    public void executed(long nanos) { executeNanos += nanos; }
    public void read(long nanos) { readNanos += nanos; }

    public Map<String, Long> timings(String prefix, long totalNanos) {
        var result = new LinkedHashMap<String, Long>();
        result.put(prefix + "DbMs", TimeUnit.NANOSECONDS.toMillis(totalNanos));
        result.put(prefix + "PoolAcquireUs", TimeUnit.NANOSECONDS.toMicros(acquireNanos));
        result.put(prefix + "SqlExecuteUs", TimeUnit.NANOSECONDS.toMicros(executeNanos));
        result.put(prefix + "ResultReadUs", TimeUnit.NANOSECONDS.toMicros(readNanos));
        result.put(prefix + "OtherUs", TimeUnit.NANOSECONDS.toMicros(
                Math.max(0L, totalNanos - acquireNanos - executeNanos - readNanos)));
        return result;
    }

    @Override public void close() {
        if (previous == null) CURRENT.remove();
        else CURRENT.set(previous);
    }
}
