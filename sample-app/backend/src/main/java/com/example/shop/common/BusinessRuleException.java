package com.example.shop.common;

/** Thrown when a request breaks a business rule (e.g. duplicate name). Mapped to HTTP 422. */
public class BusinessRuleException extends RuntimeException {

    public BusinessRuleException(String message) {
        super(message);
    }
}
