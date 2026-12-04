CREATE TABLE products (
    id               BIGINT AUTO_INCREMENT PRIMARY KEY,
    name             VARCHAR(120)   NOT NULL UNIQUE,
    description      VARCHAR(1000),
    price            DECIMAL(10, 2) NOT NULL,
    discount_percent INT            NOT NULL DEFAULT 0,
    stock            INT            NOT NULL DEFAULT 0,
    created_at       TIMESTAMP      NOT NULL
);

CREATE TABLE reviews (
    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    product_id BIGINT       NOT NULL REFERENCES products (id) ON DELETE CASCADE,
    author     VARCHAR(80)  NOT NULL,
    rating     INT          NOT NULL,
    comment    VARCHAR(2000),
    created_at TIMESTAMP    NOT NULL
);

CREATE INDEX idx_reviews_product_id ON reviews (product_id);
