package com.example.shop.product;

import java.math.BigDecimal;

/** What the API returns for a product, including computed fields. */
public record ProductResponse(
        Long id,
        String name,
        String description,
        BigDecimal price,
        int discountPercent,
        BigDecimal finalPrice,
        int stock,
        boolean inStock,
        double averageRating,
        long reviewCount) {
}
