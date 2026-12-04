package com.example.shop.review;

import com.example.shop.common.BusinessRuleException;
import com.example.shop.common.NotFoundException;
import com.example.shop.product.Product;
import com.example.shop.product.ProductRepository;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReviewService {

    private final ReviewRepository reviewRepository;
    private final ProductRepository productRepository;

    public ReviewService(ReviewRepository reviewRepository, ProductRepository productRepository) {
        this.reviewRepository = reviewRepository;
        this.productRepository = productRepository;
    }

    @Transactional(readOnly = true)
    public List<ReviewResponse> listForProduct(Long productId) {
        requireProduct(productId);
        return reviewRepository.findByProductIdOrderByCreatedAtDesc(productId).stream()
                .map(ReviewResponse::from)
                .toList();
    }

    /** Adds a review. One review per author per product; ratings must be 1–5. */
    @Transactional
    public ReviewResponse addReview(Long productId, ReviewRequest request) {
        if (request.rating() < 1 || request.rating() > 5) {
            throw new IllegalArgumentException("rating must be between 1 and 5");
        }
        Product product = requireProduct(productId);
        String author = request.author().trim();
        if (reviewRepository.existsByProductIdAndAuthorIgnoreCase(productId, author)) {
            throw new BusinessRuleException(author + " has already reviewed this product");
        }
        Review saved = reviewRepository.save(new Review(product, author, request.rating(), request.comment()));
        return ReviewResponse.from(saved);
    }

    /** Average rating rounded to 1 decimal (HALF_UP), or 0.0 when there are no reviews. */
    @Transactional(readOnly = true)
    public RatingSummary ratingSummary(Long productId) {
        long count = reviewRepository.countByProductId(productId);
        if (count == 0) {
            return new RatingSummary(0.0, 0);
        }
        Double avg = reviewRepository.averageRatingForProduct(productId);
        double rounded = BigDecimal.valueOf(avg == null ? 0.0 : avg)
                .setScale(1, RoundingMode.HALF_UP)
                .doubleValue();
        return new RatingSummary(rounded, count);
    }

    private Product requireProduct(Long productId) {
        return productRepository.findById(productId)
                .orElseThrow(() -> new NotFoundException("Product " + productId + " not found"));
    }
}
