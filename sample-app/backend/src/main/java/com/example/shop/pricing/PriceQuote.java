package com.example.shop.pricing;

import java.math.BigDecimal;

/** Price breakdown for buying {@code quantity} units of a product. */
public record PriceQuote(
        Long productId,
        int quantity,
        BigDecimal unitPrice,
        BigDecimal subtotal,
        BigDecimal discountAmount,
        BigDecimal total) {
}
