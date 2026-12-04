package com.example.shop.common;

import java.time.Instant;
import java.util.Map;

/** The JSON body returned for every error. */
public record ApiError(int status, String message, Map<String, String> fieldErrors, Instant timestamp) {

    public static ApiError of(int status, String message) {
        return new ApiError(status, message, Map.of(), Instant.now());
    }
}
