package com.example.shop.product;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.example.shop.category.CategoryRepository;
import com.example.shop.common.BusinessRuleException;
import com.example.shop.common.NotFoundException;
import com.example.shop.pricing.PriceQuote;
import com.example.shop.pricing.PricingService;
import com.example.shop.review.RatingSummary;
import com.example.shop.review.ReviewService;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class ProductServiceTest {

    @Mock
    private ProductRepository productRepository;
    @Mock
    private PricingService pricingService;
    @Mock
    private ReviewService reviewService;
    @Mock
    private CategoryRepository categoryRepository; // new mock

    @InjectMocks
    private ProductService productService;

    private Product sampleProduct;
    private RatingSummary ratingSummary;
    private PriceQuote priceQuote;

    @BeforeEach
    void setUp() {
        sampleProduct = new Product("Widget", "A widget", new BigDecimal("10.00"), 10, 5);
        sampleProduct.setId(1L);
        ratingSummary = new RatingSummary(4.5, 2L);
        priceQuote = new PriceQuote(1L, 3, new BigDecimal("9.00"), new BigDecimal("27.00"),
                new BigDecimal("0.00"), new BigDecimal("27.00"));
        // lenient stubs used in response mapping
        lenient().when(reviewService.ratingSummary(sampleProduct.getId())).thenReturn(ratingSummary);
        lenient().when(pricingService.finalUnitPrice(sampleProduct.getPrice(), sampleProduct.getDiscountPercent()))
                .thenReturn(new BigDecimal("9.00"));
    }

    @Test
    void listReturnsAllProductsWhenSearchIsBlank() {
        when(productRepository.findAllByOrderByNameAsc()).thenReturn(List.of(sampleProduct));
        List<ProductResponse> result = productService.list("");
        assertThat(result).hasSize(1);
        ProductResponse resp = result.get(0);
        assertThat(resp.id()).isEqualTo(sampleProduct.getId());
        assertThat(resp.name()).isEqualTo(sampleProduct.getName());
        verify(productRepository).findAllByOrderByNameAsc();
    }

    @Test
    void getThrowsNotFoundWhenProductMissing() {
        when(productRepository.findById(99L)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> productService.get(99L))
                .isInstanceOf(NotFoundException.class)
                .hasMessageContaining("Product 99 not found");
    }

    @Test
    void createRejectsDuplicateName() {
        ProductRequest req = new ProductRequest("Widget", "desc", new BigDecimal("5"),
                0, 10, null);
        when(productRepository.existsByNameIgnoreCase("Widget")).thenReturn(true);
        assertThatThrownBy(() -> productService.create(req))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("A product named 'Widget' already exists");
        verify(productRepository, never()).save(any());
    }

    @Test
    void updateRejectsDuplicateWhenChangingName() {
        Product existing = new Product("Gadget", "desc", new BigDecimal("20"), 0, 3);
        existing.setId(2L);
        when(productRepository.findById(2L)).thenReturn(Optional.of(existing));
        when(productRepository.existsByNameIgnoreCase("Widget")).thenReturn(true);
        ProductRequest req = new ProductRequest("Widget", "new", new BigDecimal("15"), 0, 4, null);
        assertThatThrownBy(() -> productService.update(2L, req))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("A product named 'Widget' already exists");
        verify(productRepository, never()).save(any());
    }

    @Test
    void quoteFailsWhenQuantityExceedsStock() {
        when(productRepository.findById(1L)).thenReturn(Optional.of(sampleProduct));
        assertThatThrownBy(() -> productService.quote(1L, 10))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("Only 5 units of 'Widget' in stock");
    }

    @Test
    void quoteDelegatesToPricingServiceWhenStockSufficient() {
        when(productRepository.findById(1L)).thenReturn(Optional.of(sampleProduct));
        when(pricingService.quote(sampleProduct.getId(), sampleProduct.getPrice(),
                sampleProduct.getDiscountPercent(), 3)).thenReturn(priceQuote);
        PriceQuote result = productService.quote(1L, 3);
        assertThat(result).isSameAs(priceQuote);
        verify(pricingService).quote(sampleProduct.getId(), sampleProduct.getPrice(),
                sampleProduct.getDiscountPercent(), 3);
    }

    @Test
    void deleteCallsRepositoryDelete() {
        when(productRepository.findById(1L)).thenReturn(Optional.of(sampleProduct));
        productService.delete(1L);
        verify(productRepository).delete(sampleProduct);
    }
}
