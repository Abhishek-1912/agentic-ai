package com.example.shop.review;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ReviewRepository extends JpaRepository<Review, Long> {

    List<Review> findByProductIdOrderByCreatedAtDesc(Long productId);

    long countByProductId(Long productId);

    boolean existsByProductIdAndAuthorIgnoreCase(Long productId, String author);

    /** Average rating, or null when the product has no reviews. */
    @Query("select avg(r.rating) from Review r where r.product.id = :productId")
    Double averageRatingForProduct(@Param("productId") Long productId);
}
