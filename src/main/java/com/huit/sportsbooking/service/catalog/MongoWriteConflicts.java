package com.huit.sportsbooking.service.catalog;

import com.mongodb.MongoException;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DuplicateKeyException;

/** Spring Data may wrap MongoDB transaction write conflicts as UncategorizedMongoDbException. */
final class MongoWriteConflicts {
    private MongoWriteConflicts() {}
    static boolean isConflict(RuntimeException error) {
        if (error instanceof ConcurrencyFailureException || error instanceof DuplicateKeyException) return true;
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof MongoException mongo && (mongo.getCode() == 112
                    || mongo.hasErrorLabel(MongoException.TRANSIENT_TRANSACTION_ERROR_LABEL))) return true;
        }
        return false;
    }
}
