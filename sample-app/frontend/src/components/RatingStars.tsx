import { stars } from '../utils/format';

interface Props {
  rating: number;
  count: number;
}

export function RatingStars({ rating, count }: Props) {
  if (count === 0) {
    return <span className="rating muted">No reviews yet</span>;
  }
  return (
    <span className="rating" aria-label={`Rated ${rating.toFixed(1)} out of 5`}>
      <span aria-hidden="true">{stars(rating)}</span> {rating.toFixed(1)} ({count}{' '}
      {count === 1 ? 'review' : 'reviews'})
    </span>
  );
}
