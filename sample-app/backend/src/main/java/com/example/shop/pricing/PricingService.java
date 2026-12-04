package com.example.shop.pricing;

import java.math.BigDecimal;
import java.math.RoundingMode;
import org.springframework.stereotype.Service;

/**
 * Pure price calculations (no database). Rules:
 * <ul>
 *   <li>The product discount (0–90%) is applied to the unit price.</li>
 *   <li>Buying {@value #BULK_THRESHOLD} or more units gives an extra {@value #BULK_EXTRA_PERCENT}% off the subtotal.</li>
 *   <li>All money is rounded to 2 decimals, HALF_UP.</li>
 * </ul>
 */
@Service
public class PricingService {

    static final int BULK_THRESHOLD = 10;
    static final int BULK_EXTRA_PERCENT = 5;
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    /** Unit price after the product's own discount. */
    public BigDecimal finalUnitPrice(BigDecimal price, int discountPercent) {
        if (price == null || price.signum() <= 0) {
            throw new IllegalArgumentException("price must be positive");
        }
        if (discountPercent < 0 || discountPercent > 90) {
            throw new IllegalArgumentException("discountPercent must be between 0 and 90");
        }
        BigDecimal multiplier = HUNDRED.subtract(BigDecimal.valueOf(discountPercent)).divide(HUNDRED);
        return price.multiply(multiplier).setScale(2, RoundingMode.HALF_UP);
    }

    /** Full quote for a quantity, including the bulk discount. */
    public PriceQuote quote(Long productId, BigDecimal price, int discountPercent, int quantity) {
        if (quantity < 1) {
            throw new IllegalArgumentException("quantity must be at least 1");
        }
        BigDecimal unitPrice = finalUnitPrice(price, discountPercent);
        BigDecimal subtotal = unitPrice.multiply(BigDecimal.valueOf(quantity)).setScale(2, RoundingMode.HALF_UP);

        BigDecimal discountAmount = BigDecimal.ZERO.setScale(2);
        if (quantity >= BULK_THRESHOLD) {
            discountAmount = subtotal.multiply(BigDecimal.valueOf(BULK_EXTRA_PERCENT))
                    .divide(HUNDRED, 2, RoundingMode.HALF_UP);
        }
        BigDecimal total = subtotal.subtract(discountAmount);
        return new PriceQuote(productId, quantity, unitPrice, subtotal, discountAmount, total);
    }
}
