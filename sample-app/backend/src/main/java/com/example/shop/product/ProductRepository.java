package com.example.shop.product;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ProductRepository extends JpaRepository<Product, Long> {

    boolean existsByNameIgnoreCase(String name);

    List<Product> findByNameContainingIgnoreCaseOrderByNameAsc(String query);

    List<Product> findAllByOrderByNameAsc();
}
