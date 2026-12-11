package com.huit.sportsbooking.service.account;

import com.huit.sportsbooking.common.AppException;
import com.huit.sportsbooking.common.ErrorCode;
import com.huit.sportsbooking.common.RedisStreamPublisher;
import com.huit.sportsbooking.dto.account.UpdateProfileRequest;
import com.huit.sportsbooking.model.mongo.CategoryDocument;
import com.huit.sportsbooking.model.mongo.UserDocument;
import com.huit.sportsbooking.repository.mongo.CategoryMongoRepository;
import com.huit.sportsbooking.repository.mongo.UserMongoRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ProfileServiceTest {
    private UserMongoRepository users;
    private CategoryMongoRepository categories;
    private MongoTemplate mongo;
    private RedisStreamPublisher events;
    private ProfileService service;
    private UserDocument user;

    @BeforeEach
    void setUp() {
        users = mock(UserMongoRepository.class);
        categories = mock(CategoryMongoRepository.class);
        mongo = mock(MongoTemplate.class);
        events = mock(RedisStreamPublisher.class);
        service = new ProfileService(users, categories, mongo, events, JsonMapper.builder().build());
        user = new UserDocument();
        user.setId("01JU0001");
        user.setFullName("Nguyễn Văn An");
        user.setRole("CUSTOMER");
        user.setStatus("ACTIVE");
        when(users.findById(user.getId())).thenReturn(Optional.of(user));
    }

    @Test
    void legacyUserWithoutProfileGetsEmptyCollections() {
        var response = service.get(user.getId());
        assertEquals(List.of(), response.favoriteSports());
        assertEquals(Map.of(), response.skillLevels());
        verifyNoInteractions(mongo, events);
    }

    @Test
    void rejectsMissingLockedAndDeletedUsersWithoutWritingOrPublishing() {
        assertEquals(ErrorCode.UNAUTHORIZED, assertThrows(AppException.class, () -> service.get(null)).getErrorCode());
        when(users.findById("missing")).thenReturn(Optional.empty());
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class, () -> service.get("missing")).getErrorCode());
        user.setStatus("LOCKED");
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.update(user.getId(), emptyProfile())).getErrorCode());
        user.setStatus("ACTIVE");
        user.setDeletedAt(Instant.now());
        assertEquals(ErrorCode.RESOURCE_NOT_FOUND, assertThrows(AppException.class, () -> service.get(user.getId())).getErrorCode());
        verifyNoInteractions(mongo, events);
    }

    @Test
    void rejectsInvalidFieldsBeforeDatabaseWrite() {
        List<UpdateProfileRequest> invalid = List.of(
                new UpdateProfileRequest(" ", null, List.of(), Map.of()),
                new UpdateProfileRequest("x".repeat(151), null, List.of(), Map.of()),
                new UpdateProfileRequest("An", "12345", List.of(), Map.of()),
                new UpdateProfileRequest("An", null, null, Map.of()),
                new UpdateProfileRequest("An", null, List.of(), null),
                new UpdateProfileRequest("An", null, List.of("BADMINTON"), Map.of("BADMINTON", 0)),
                new UpdateProfileRequest("An", null, List.of("BADMINTON"), Map.of("BADMINTON", 6)),
                new UpdateProfileRequest("An", null, List.of(), Map.of("BADMINTON", 3)));
        for (var request : invalid) {
            assertEquals(ErrorCode.INVALID_REQUEST, assertThrows(AppException.class,
                    () -> service.update(user.getId(), request)).getErrorCode());
        }
        verifyNoInteractions(mongo, events);
    }

    @Test
    void rejectsUnknownOrInactiveSport() {
        when(categories.findByTypeAndActiveTrue("SPORT")).thenReturn(List.of());
        assertThrows(AppException.class, () -> service.update(user.getId(),
                new UpdateProfileRequest("An", null, List.of("BADMINTON"), Map.of())));
        verifyNoInteractions(mongo, events);
    }

    @Test
    void savesOnlyEditableFieldsAndPublishesNormalizedProfileAfterSave() {
        CategoryDocument sport = new CategoryDocument();
        sport.setCode("BADMINTON");
        when(categories.findByTypeAndActiveTrue("SPORT")).thenReturn(List.of(sport));
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class)))
                .thenReturn(user);
        when(events.publishEvent(eq("UserUpdated"), anyMap())).thenReturn("event-1");
        var result = service.update(user.getId(), new UpdateProfileRequest(" An ", "+84901000001",
                List.of(" badminton ", "BADMINTON"), Map.of(" badminton ", 3)));
        assertTrue(result.eventPublished());
        ArgumentCaptor<Query> query = ArgumentCaptor.forClass(Query.class);
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        var order = inOrder(mongo, events);
        order.verify(mongo).findAndModify(query.capture(), update.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        order.verify(events).publishEvent(eq("UserUpdated"), argThat(payload ->
                user.getId().equals(payload.get("userId")) && "An".equals(payload.get("fullName"))
                        && "[\"BADMINTON\"]".equals(payload.get("favoriteSports"))
                        && "{\"BADMINTON\":3}".equals(payload.get("skillLevels"))));
        assertEquals(user.getId(), query.getValue().getQueryObject().get("_id"));
        assertEquals("ACTIVE", query.getValue().getQueryObject().get("status"));
        assertTrue(query.getValue().getQueryObject().containsKey("deletedAt"));
        Map<?, ?> fields = (Map<?, ?>) update.getValue().getUpdateObject().get("$set");
        assertEquals(Map.of("fullName", "An", "phone", "0901000001", "profile.favoriteSports", List.of("BADMINTON"),
                "profile.skillLevels", Map.of("BADMINTON", 3)), fields);
        verify(users, never()).save(any());
    }

    @Test
    void clearingPhoneUnsetsUniqueFieldAndRedisFailureKeepsSavedProfile() {
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class)))
                .thenReturn(user);
        when(events.publishEvent(eq("UserUpdated"), anyMap())).thenReturn(null);
        var result = service.update(user.getId(), emptyProfile());
        assertFalse(result.eventPublished());
        assertEquals(user.getId(), result.profile().id());
        ArgumentCaptor<Update> update = ArgumentCaptor.forClass(Update.class);
        verify(mongo).findAndModify(any(Query.class), update.capture(), any(FindAndModifyOptions.class), eq(UserDocument.class));
        assertTrue(((Map<?, ?>) update.getValue().getUpdateObject().get("$unset")).containsKey("phone"));
    }

    @Test
    void duplicatePhoneReturnsConflictWithoutPublishing() {
        when(mongo.findAndModify(any(Query.class), any(Update.class), any(FindAndModifyOptions.class), eq(UserDocument.class)))
                .thenThrow(new DuplicateKeyException("phone"));
        assertEquals(ErrorCode.PHONE_ALREADY_EXISTS, assertThrows(AppException.class,
                () -> service.update(user.getId(), emptyProfile())).getErrorCode());
        verifyNoInteractions(events);
    }

    @Test
    void concurrentAccountLockPreventsUpdateAndEvent() {
        // Mongo's status/deletedAt condition no longer matches after admin locks the account.
        assertEquals(ErrorCode.FORBIDDEN, assertThrows(AppException.class,
                () -> service.update(user.getId(), emptyProfile())).getErrorCode());
        verifyNoInteractions(events);
    }

    private UpdateProfileRequest emptyProfile() {
        return new UpdateProfileRequest("An", "", List.of(), Map.of());
    }
}
