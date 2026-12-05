package com.example.shop.category;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** DTO for creating a new category. */
public record CategoryRequest(
        @NotBlank @Size(max = 120) String name) {
}
