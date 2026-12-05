package com.example.shop.product;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;

/** Body for creating or updating a product. */
public record ProductRequest(
        @NotBlank @Size(max = 120) String name,
        @Size(max = 1000) String description,
        @NotNull @DecimalMin(value = "0.01", message = "price must be at least 0.01") BigDecimal price,
        @Min(0) @Max(90) int discountPercent,
        @Min(0) int stock,
        Long categoryId) {
}
