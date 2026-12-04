package com.example.shop.review;

/** Average rating (1 decimal, 0.0 when there are no reviews) and the number of reviews. */
public record RatingSummary(double average, long count) {
}
