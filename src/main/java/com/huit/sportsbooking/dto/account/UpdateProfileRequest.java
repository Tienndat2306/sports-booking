package com.huit.sportsbooking.dto.account;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.annotation.JsonDeserialize;

/** Complete replacement of the editable profile fields; no account administration fields. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record UpdateProfileRequest(String fullName, String phone,
                                   List<String> favoriteSports,
                                   @JsonDeserialize(contentUsing = SkillLevelDeserializer.class)
                                   Map<String, Integer> skillLevels) {}
