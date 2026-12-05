package com.example.shop.product;

import java.math.BigDecimal;
import com.example.shop.category.CategoryResponse;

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
        long reviewCount,
        CategoryResponse category) {
}
