import type { NewReview, PriceQuote, Product, Review, Category } from '../types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.message ?? `Request failed (${res.status})`, body?.fieldErrors);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export function listProducts(search = ''): Promise<Product[]> {
  const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
  return request<Product[]>(`/api/products${query}`);
}

export function getQuote(productId: number, quantity: number): Promise<PriceQuote> {
  return request<PriceQuote>(`/api/products/${productId}/quote?quantity=${quantity}`);
}

export function listReviews(productId: number): Promise<Review[]> {
  return request<Review[]>(`/api/products/${productId}/reviews`);
}

export function addReview(productId: number, review: NewReview): Promise<Review> {
  return request<Review>(`/api/products/${productId}/reviews`, {
    method: 'POST',
    body: JSON.stringify(review),
  });
}

export function listCategories(): Promise<Category[]> {
  return request<Category[]>('/api/categories');
}

export function createCategory(category: { name: string }): Promise<Category> {
  return request<Category>('/api/categories', {
    method: 'POST',
    body: JSON.stringify(category),
  });
}
