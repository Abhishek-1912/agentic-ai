package com.example.shop;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

/** The only test in the project on purpose: agent #1 (test writer) adds the rest. */
@SpringBootTest
class ShopApplicationTests {

    @Test
    void contextLoads() {
        // Starts the whole app (Flyway migrations + JPA validation) and checks nothing blows up.
    }
}
