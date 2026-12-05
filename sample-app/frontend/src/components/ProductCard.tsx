import type { Product } from '../types';
import { formatPrice } from '../utils/format';
import { RatingStars } from './RatingStars';

interface Props {
  product: Product;
  onSelect: (product: Product) => void;
}

export function ProductCard({ product, onSelect }: Props) {
  const discounted = product.discountPercent > 0;
  return (
    <article className="card">
      <h2>{product.name}</h2>
      {product.description && <p className="muted">{product.description}</p>}
      <p>
        <strong>{formatPrice(product.finalPrice)}</strong>
        {discounted && (
          <>
            {' '}
            <s className="muted">{formatPrice(product.price)}</s>{' '}
            <span className="badge">{product.discountPercent}% off</span>
          </>
        )}
      </p>
      {product.category && (
        <p className="muted">Category: {product.category.name}</p>
      )}
      <RatingStars rating={product.averageRating} count={product.reviewCount} />
      <p>{product.inStock ? `${product.stock} in stock` : 'Out of stock'}</p>
      <button type="button" onClick={() => onSelect(product)}>
        View details
      </button>
    </article>
  );
}
