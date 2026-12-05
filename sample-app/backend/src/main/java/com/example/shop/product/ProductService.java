package com.example.shop.product;

import com.example.shop.category.Category;
import com.example.shop.category.CategoryRepository;
import com.example.shop.category.CategoryResponse;
import com.example.shop.common.BusinessRuleException;
import com.example.shop.common.NotFoundException;
import com.example.shop.pricing.PriceQuote;
import com.example.shop.pricing.PricingService;
import com.example.shop.review.RatingSummary;
import com.example.shop.review.ReviewService;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProductService {

    private final ProductRepository productRepository;
    private final PricingService pricingService;
    private final ReviewService reviewService;
    private final CategoryRepository categoryRepository;

    public ProductService(ProductRepository productRepository, PricingService pricingService,
                          ReviewService reviewService, CategoryRepository categoryRepository) {
        this.productRepository = productRepository;
        this.pricingService = pricingService;
        this.reviewService = reviewService;
        this.categoryRepository = categoryRepository;
    }

    /** All products sorted by name, optionally filtered by a name search. */
    @Transactional(readOnly = true)
    public List<ProductResponse> list(String search) {
        List<Product> products = (search == null || search.isBlank())
                ? productRepository.findAllByOrderByNameAsc()
                : productRepository.findByNameContainingIgnoreCaseOrderByNameAsc(search.trim());
        return products.stream().map(this::toResponse).toList();
    }

    @Transactional(readOnly = true)
    public ProductResponse get(Long id) {
        return toResponse(requireProduct(id));
    }

    @Transactional
    public ProductResponse create(ProductRequest request) {
        String name = request.name().trim();
        if (productRepository.existsByNameIgnoreCase(name)) {
            throw new BusinessRuleException("A product named '" + name + "' already exists");
        }
        Product product = new Product(name, request.description(), request.price(),
                request.discountPercent(), request.stock());
        // set category if provided
        if (request.categoryId() != null) {
            Category category = categoryRepository.findById(request.categoryId())
                    .orElseThrow(() -> new NotFoundException("Category " + request.categoryId() + " not found"));
            product.setCategory(category);
        }
        return toResponse(productRepository.save(product));
    }

    @Transactional
    public ProductResponse update(Long id, ProductRequest request) {
        Product product = requireProduct(id);
        String name = request.name().trim();
        if (!product.getName().equalsIgnoreCase(name) && productRepository.existsByNameIgnoreCase(name)) {
            throw new BusinessRuleException("A product named '" + name + "' already exists");
        }
        product.setName(name);
        product.setDescription(request.description());
        product.setPrice(request.price());
        product.setDiscountPercent(request.discountPercent());
        product.setStock(request.stock());
        // handle category change
        if (request.categoryId() != null) {
            Category category = categoryRepository.findById(request.categoryId())
                    .orElseThrow(() -> new NotFoundException("Category " + request.categoryId() + " not found"));
            product.setCategory(category);
        } else {
            product.setCategory(null);
        }
        return toResponse(productRepository.save(product));
    }

    @Transactional
    public void delete(Long id) {
        Product product = requireProduct(id);
        productRepository.delete(product);
    }

    /** Price quote for buying {@code quantity} units. Fails if there is not enough stock. */
    @Transactional(readOnly = true)
    public PriceQuote quote(Long id, int quantity) {
        Product product = requireProduct(id);
        if (quantity > product.getStock()) {
            throw new BusinessRuleException("Only " + product.getStock() + " units of '"
                    + product.getName() + "' in stock");
        }
        return pricingService.quote(product.getId(), product.getPrice(), product.getDiscountPercent(), quantity);
    }

    private Product requireProduct(Long id) {
        return productRepository.findById(id)
                .orElseThrow(() -> new NotFoundException("Product " + id + " not found"));
    }

    private ProductResponse toResponse(Product p) {
        RatingSummary rating = reviewService.ratingSummary(p.getId());
        CategoryResponse categoryResponse = null;
        Category cat = p.getCategory();
        if (cat != null) {
            categoryResponse = new CategoryResponse(cat.getId(), cat.getName());
        }
        return new ProductResponse(
                p.getId(),
                p.getName(),
                p.getDescription(),
                p.getPrice(),
                p.getDiscountPercent(),
                pricingService.finalUnitPrice(p.getPrice(), p.getDiscountPercent()),
                p.getStock(),
                p.isInStock(),
                rating.average(),
                rating.count(),
                categoryResponse);
    }
}
