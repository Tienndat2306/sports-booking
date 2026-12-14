package com.huit.sportsbooking.dto.booking;

import java.util.List;

/**
 * Kết quả API xem lịch 17 khung giờ theo sân và ngày (UC09: GET /api/v1/courts/{id}/schedule?day=).
 */
public class CourtScheduleResponse {

    private String courtId;
    private String courtName;
    private String facilityId;
    private String sportCode;
    private String day;             // YYYY-MM-DD
    private String dayType;         // WEEKDAY | WEEKEND | HOLIDAY
    private int slotMinutes = 60;   // 30 | 60
    private boolean fromCache;
    private boolean redisAvailable;
    private List<SlotScheduleItem> slots;

    public CourtScheduleResponse() {
    }

    public CourtScheduleResponse(String courtId, String courtName, String facilityId,
                                 String sportCode, String day, String dayType,
                                 boolean fromCache, boolean redisAvailable,
                                 List<SlotScheduleItem> slots) {
        this.courtId = courtId;
        this.courtName = courtName;
        this.facilityId = facilityId;
        this.sportCode = sportCode;
        this.day = day;
        this.dayType = dayType;
        this.fromCache = fromCache;
        this.redisAvailable = redisAvailable;
        this.slots = slots;
    }

    public String getCourtId() { return courtId; }
    public void setCourtId(String courtId) { this.courtId = courtId; }
    public String getCourtName() { return courtName; }
    public void setCourtName(String courtName) { this.courtName = courtName; }
    public String getFacilityId() { return facilityId; }
    public void setFacilityId(String facilityId) { this.facilityId = facilityId; }
    public String getSportCode() { return sportCode; }
    public void setSportCode(String sportCode) { this.sportCode = sportCode; }
    public String getDay() { return day; }
    public void setDay(String day) { this.day = day; }
    public String getDayType() { return dayType; }
    public void setDayType(String dayType) { this.dayType = dayType; }
    public int getSlotMinutes() { return slotMinutes; }
    public void setSlotMinutes(int slotMinutes) { this.slotMinutes = slotMinutes; }
    public boolean isFromCache() { return fromCache; }
    public void setFromCache(boolean fromCache) { this.fromCache = fromCache; }
    public boolean isRedisAvailable() { return redisAvailable; }
    public void setRedisAvailable(boolean redisAvailable) { this.redisAvailable = redisAvailable; }
    public List<SlotScheduleItem> getSlots() { return slots; }
    public void setSlots(List<SlotScheduleItem> slots) { this.slots = slots; }
}
