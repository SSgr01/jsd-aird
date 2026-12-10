package com.jsd.aird.shared.resource;

import com.jsd.aird.shared.error.*;
import java.util.concurrent.TimeUnit;

/** A nested operation can shorten a deadline, never extend its caller's deadline. */
public final class OperationBudget {
    public enum Kind { READ, WRITE, HEAVY, UPLOAD }
    private record ReadDatabaseLimits(int sqlMillis, int transactionMillis) { }
    private record State(Kind kind,long deadline,java.util.List<AutoCloseable> resources,
                         Integer sqlMillis,Integer transactionMillis,ReadDatabaseLimits readLimits) { }
    private static final ThreadLocal<State> CURRENT=new ThreadLocal<>();
    private OperationBudget(){ }
    public static Scope open(Kind kind,long millis){
        var previous=CURRENT.get();long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(millis);
        if(previous!=null){deadline=Math.min(deadline,previous.deadline());if(previous.kind().ordinal()<kind.ordinal())kind=previous.kind();}
        var resources=previous==null?new java.util.ArrayList<AutoCloseable>():previous.resources();
        CURRENT.set(new State(kind,deadline,resources,previous==null?null:previous.sqlMillis(),
                previous==null?null:previous.transactionMillis(),previous==null?null:previous.readLimits()));
        return new Scope(previous,resources);
    }
    public static Scope readDatabaseWork(long operationMillis, int sqlMillis, int transactionMillis) {
        if (sqlMillis < 1 || transactionMillis < sqlMillis || operationMillis < transactionMillis)
            throw new IllegalArgumentException("Invalid read database limits");
        var scope = open(Kind.READ, operationMillis);
        var state = CURRENT.get();
        var limits = tighterReadLimits(state.readLimits(), new ReadDatabaseLimits(sqlMillis, transactionMillis));
        CURRENT.set(new State(state.kind(), state.deadline(), state.resources(), state.sqlMillis(),
                state.transactionMillis(), limits));
        return scope;
    }
    private static ReadDatabaseLimits tighterReadLimits(ReadDatabaseLimits first, ReadDatabaseLimits second) {
        if (first == null) return second;
        if (second == null) return first;
        return new ReadDatabaseLimits(Math.min(first.sqlMillis(), second.sqlMillis()),
                Math.min(first.transactionMillis(), second.transactionMillis()));
    }
    /** A dedicated heavy database write can use its own finite limits, but never renew its caller's deadline. */
    public static Scope heavyDatabaseWrite(int sqlMillis,int transactionMillis){
        return heavyDatabaseWork(sqlMillis,transactionMillis);
    }
    /** Apply operation-specific database limits within the remaining request or job deadline. */
    public static Scope heavyDatabaseWork(int sqlMillis,int transactionMillis){
        if(sqlMillis<1 || transactionMillis<sqlMillis)throw new IllegalArgumentException("Invalid database limits");
        var scope=open(Kind.HEAVY,transactionMillis);
        var state=CURRENT.get();
        CURRENT.set(new State(state.kind(),state.deadline(),state.resources(),
                state.sqlMillis()==null?sqlMillis:Math.min(sqlMillis,state.sqlMillis()),
                state.transactionMillis()==null?transactionMillis:Math.min(transactionMillis,state.transactionMillis()),
                state.readLimits()));
        return scope;
    }
    public static Kind kind(){var state=CURRENT.get();return state==null?Kind.WRITE:state.kind();}
    public static boolean active(){return CURRENT.get()!=null;}
    /** Capture the absolute deadline before queueing; worker reservations are owned by that worker. */
    public static <T> java.util.concurrent.Callable<T> propagate(java.util.concurrent.Callable<T> work){
        var inherited=CURRENT.get();
        return ()->{
            if(inherited==null)return work.call();
            var previous=CURRENT.get();
            var resources=new java.util.ArrayList<AutoCloseable>();
            long deadline=previous==null?inherited.deadline():Math.min(inherited.deadline(),previous.deadline());
            var kind=previous==null||inherited.kind().ordinal()<previous.kind().ordinal()?inherited.kind():previous.kind();
            Integer sql=inherited.sqlMillis(),transaction=inherited.transactionMillis();
            if(previous!=null){
                if(previous.sqlMillis()!=null)sql=sql==null?previous.sqlMillis():Math.min(sql,previous.sqlMillis());
                if(previous.transactionMillis()!=null)transaction=transaction==null?previous.transactionMillis():Math.min(transaction,previous.transactionMillis());
            }
            var readLimits=tighterReadLimits(inherited.readLimits(),previous==null?null:previous.readLimits());
            CURRENT.set(new State(kind,deadline,resources,sql,transaction,readLimits));
            try(var alarm=new DeadlineInterrupt(remainingMillis())){check();return work.call();}
            finally{
                for(int i=resources.size()-1;i>=0;i--)try{resources.get(i).close();}catch(Exception ignored){ }
                if(previous==null)CURRENT.remove();else CURRENT.set(previous);
            }
        };
    }
    public static void hold(AutoCloseable resource){var state=CURRENT.get();if(state==null)throw new IllegalStateException("No operation owns this reservation");state.resources().add(resource);}
    public static long remainingMillis(){var state=CURRENT.get();return state==null?Long.MAX_VALUE:Math.max(0,TimeUnit.NANOSECONDS.toMillis(state.deadline()-System.nanoTime()));}
    public static void check(){if(Thread.currentThread().isInterrupted() || remainingMillis()==0)throw new ApiException(ApiErrorCode.OPERATION_TIMEOUT);}
    public static int sqlMillis(CapacityProperties p) {
        check();
        var state = CURRENT.get();
        var limit = switch (kind()) {
            case READ -> state.readLimits() == null ? p.readSqlMillis() : state.readLimits().sqlMillis();
            case HEAVY, UPLOAD -> state.sqlMillis() == null ? p.heavySqlMillis() : state.sqlMillis();
            case WRITE -> p.writeSqlMillis();
        };
        return (int) Math.max(1, Math.min(remainingMillis(), limit));
    }
    public static int transactionMillis(CapacityProperties p) {
        check();
        var state = CURRENT.get();
        var limit = switch (kind()) {
            case READ -> state.readLimits() == null ? p.readTransactionMillis() : state.readLimits().transactionMillis();
            case HEAVY, UPLOAD -> state.transactionMillis() == null
                    ? p.heavyTransactionMillis() : state.transactionMillis();
            case WRITE -> p.writeTransactionMillis();
        };
        return (int) Math.max(1, Math.min(remainingMillis(), limit));
    }
    public static final class Scope implements AutoCloseable {
        private final State previous;private boolean closed;
        private final java.util.List<AutoCloseable> resources;
        private Scope(State previous,java.util.List<AutoCloseable> resources){this.previous=previous;this.resources=resources;}
        @Override public void close(){if(!closed){closed=true;if(previous==null){CURRENT.remove();for(int i=resources.size()-1;i>=0;i--)try{resources.get(i).close();}catch(Exception ignored){ }}else CURRENT.set(previous);}}
    }
}
