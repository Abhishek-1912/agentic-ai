import { useCallback, useEffect, useState } from 'react';
import { addReview, listReviews } from '../api/client';
import type { NewReview, Product, Review } from '../types';
import { stars } from '../utils/format';
import { QuoteCalculator } from './QuoteCalculator';
import { ReviewForm } from './ReviewForm';

interface Props {
  product: Product;
  onClose: () => void;
  onReviewAdded: () => void;
}

export function ProductDetails({ product, onClose, onReviewAdded }: Props) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setReviews(await listReviews(product.id));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load reviews.');
    }
  }, [product.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAdd(review: NewReview) {
    await addReview(product.id, review);
    await load();
    onReviewAdded();
  }

  return (
    <aside className="details">
      <button type="button" onClick={onClose}>
        Close
      </button>
      <h2>{product.name}</h2>
      <QuoteCalculator productId={product.id} />
      <h3>Reviews</h3>
      {error && <p role="alert">{error}</p>}
      <ul>
        {reviews.map((r) => (
          <li key={r.id}>
            <strong>{r.author}</strong> {stars(r.rating)}
            {r.comment && <p>{r.comment}</p>}
          </li>
        ))}
      </ul>
      <ReviewForm onSubmit={handleAdd} />
    </aside>
  );
}
