package com.example.shop.review;

import java.time.Instant;

public record ReviewResponse(Long id, Long productId, String author, int rating, String comment, Instant createdAt) {

    static ReviewResponse from(Review review) {
        return new ReviewResponse(
                review.getId(),
                review.getProduct().getId(),
                review.getAuthor(),
                review.getRating(),
                review.getComment(),
                review.getCreatedAt());
    }
}
