INSERT INTO products (name, description, price, discount_percent, stock, created_at) VALUES
    ('Mechanical Keyboard', 'Hot-swappable 75% keyboard with brown switches', 89.99, 10, 25, CURRENT_TIMESTAMP),
    ('USB-C Hub', '7-in-1 hub with HDMI and card reader', 39.50, 0, 100, CURRENT_TIMESTAMP),
    ('Noise Cancelling Headphones', 'Over-ear, 30h battery', 199.00, 25, 8, CURRENT_TIMESTAMP),
    ('Laptop Stand', 'Aluminium, adjustable height', 45.00, 0, 0, CURRENT_TIMESTAMP);

INSERT INTO reviews (product_id, author, rating, comment, created_at) VALUES
    (1, 'Priya', 5, 'Great typing feel.', CURRENT_TIMESTAMP),
    (1, 'Rahul', 4, 'Solid, a bit loud.', CURRENT_TIMESTAMP),
    (3, 'Meera', 3, 'Good sound, average ANC.', CURRENT_TIMESTAMP);
