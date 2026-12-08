package com.huit.sportsbooking.service.catalog;

import com.mongodb.MongoException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.*;
import static org.junit.jupiter.api.Assertions.*;

class MongoWriteConflictsTest {
    @Test void detectsWrappedMongoWriteConflictWithoutTreatingOtherFailuresAsConflicts() {
        assertTrue(MongoWriteConflicts.isConflict(new DataAccessResourceFailureException("wrapped", new MongoException(112, "write conflict"))));
        MongoException transientError = new MongoException(251, "transaction aborted");
        transientError.addLabel(MongoException.TRANSIENT_TRANSACTION_ERROR_LABEL);
        assertTrue(MongoWriteConflicts.isConflict(new DataAccessResourceFailureException("wrapped", transientError)));
        assertTrue(MongoWriteConflicts.isConflict(new ConcurrencyFailureException("conflict")));
        assertTrue(MongoWriteConflicts.isConflict(new DuplicateKeyException("duplicate")));
        assertFalse(MongoWriteConflicts.isConflict(new DataAccessResourceFailureException("connection failed")));
        assertFalse(MongoWriteConflicts.isConflict(new DataAccessResourceFailureException("wrapped", new MongoException(13, "permission denied"))));
    }
}
