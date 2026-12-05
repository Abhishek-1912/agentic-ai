// Mirrors the backend DTOs.
export interface Product {
  id: number;
  name: string;
  description: string | null;
  price: number;
  discountPercent: number;
  finalPrice: number;
  stock: number;
  inStock: boolean;
  averageRating: number;
  reviewCount: number;
  // optional category field
  category?: Category;
}

export interface Review {
  id: number;
  productId: number;
  author: string;
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface NewReview {
  author: string;
  rating: number;
  comment: string;
}

export interface PriceQuote {
  productId: number;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  discountAmount: number;
  total: number;
}

// New interface for product categories
export interface Category {
  id: number;
  name: string;
}
