package com.jsd.aird.shared.resource;

import com.jsd.aird.shared.error.*;
import java.sql.*;
import org.springframework.dao.*;

public final class ResourceFailures {
    private ResourceFailures(){ }
    public static boolean isProgramLimitExceeded(Throwable error) {
        var pending = new java.util.ArrayDeque<Throwable>();
        var seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<Throwable, Boolean>());
        if (error != null) pending.add(error);
        while (!pending.isEmpty()) {
            var current = pending.removeFirst();
            if (!seen.add(current)) continue;
            if (current instanceof SQLException sql) {
                if ("54000".equals(sql.getSQLState())) return true;
                if (sql.getNextException() != null) pending.add(sql.getNextException());
            }
            if (current instanceof org.springframework.transaction.TransactionSystemException transaction
                    && transaction.getApplicationException() != null) {
                pending.add(transaction.getApplicationException());
            }
            if (current.getCause() != null) pending.add(current.getCause());
        }
        return false;
    }

    public static ApiErrorCode code(Throwable error){
        if(OperationBudget.remainingMillis()==0 || Thread.currentThread().isInterrupted())return ApiErrorCode.OPERATION_TIMEOUT;
        // Spring can wrap PostgreSQL program limits as transient resource failures.
        if (isProgramLimitExceeded(error)) return null;
        for (Throwable current = error; current != null; current = current.getCause()) {
            if (current instanceof java.net.SocketTimeoutException) return ApiErrorCode.OPERATION_TIMEOUT;
            if (current instanceof org.springframework.transaction.TransactionSystemException transaction
                    && transaction.getApplicationException() != null) {
                var applicationCode = code(transaction.getApplicationException());
                if (applicationCode != null) return applicationCode;
            }
        }
        for(Throwable current=error;current!=null;current=current.getCause()){
            if(current instanceof java.util.concurrent.RejectedExecutionException)return ApiErrorCode.SERVER_BUSY;
            if(current instanceof InterruptedException)return ApiErrorCode.OPERATION_TIMEOUT;
            if(current instanceof ApiException api)return api.errorCode();
            if(current instanceof SQLException sql){String state=sql.getSQLState();
                if("55P03".equals(state))return sql.getMessage()!=null && sql.getMessage().contains("aird:queue-capacity")?ApiErrorCode.SERVER_BUSY:ApiErrorCode.DATABASE_BUSY;
                if("57014".equals(state)||"25P03".equals(state)||"25P04".equals(state))return ApiErrorCode.OPERATION_TIMEOUT;
                if("40P01".equals(state)||"40001".equals(state))return ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT;
            }
            if(current instanceof SQLTimeoutException || current instanceof QueryTimeoutException || current instanceof org.springframework.transaction.TransactionTimedOutException)return ApiErrorCode.OPERATION_TIMEOUT;
            if(current instanceof SQLTransientConnectionException || current instanceof DataAccessResourceFailureException)return ApiErrorCode.DATABASE_BUSY;
        }
        return null;
    }
}
