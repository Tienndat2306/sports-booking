package com.huit.sportsbooking.controller.api;

import com.huit.sportsbooking.common.UserContext;
import com.huit.sportsbooking.model.mongo.NotificationDocument;
import com.huit.sportsbooking.repository.mongo.NotificationMongoRepository;
import com.huit.sportsbooking.service.account.SessionService;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class NotificationApiControllerTest {

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private void auth(String userId) {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setAttribute(UserContext.AUTHENTICATED_USER, new SessionService.AuthenticatedUser(userId, "CUSTOMER"));
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
    }

    @Test
    void listsInboxCountsUnreadAndMarksRead() {
        auth("01JU0001");
        NotificationMongoRepository repo = mock(NotificationMongoRepository.class);
        NotificationDocument unread = new NotificationDocument();
        unread.setId("N1");
        unread.setUserId("01JU0001");
        unread.setTitle("Thông báo mới");
        unread.setCreatedAt(Instant.now());

        NotificationDocument read = new NotificationDocument();
        read.setId("N2");
        read.setUserId("01JU0001");
        read.setTitle("Thông báo cũ");
        read.setReadAt(Instant.now());
        read.setCreatedAt(Instant.now().minusSeconds(60));

        when(repo.findByUserIdOrderByCreatedAtDesc("01JU0001")).thenReturn(List.of(unread, read));
        when(repo.findById("N1")).thenReturn(Optional.of(unread));

        NotificationApiController ctrl = new NotificationApiController(repo);
        var inbox = ctrl.list(20).data();
        assertEquals(2, inbox.items().size());
        assertEquals(1, inbox.unreadCount());

        ctrl.markRead("N1");
        assertNotNull(unread.getReadAt());
        verify(repo).save(unread);
    }
}
