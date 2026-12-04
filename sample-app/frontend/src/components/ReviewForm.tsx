import { useState, type FormEvent } from 'react';
import type { NewReview } from '../types';

interface Props {
  onSubmit: (review: NewReview) => Promise<void>;
}

export function ReviewForm({ onSubmit }: Props) {
  const [author, setAuthor] = useState('');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!author.trim()) {
      setError('Please enter your name.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onSubmit({ author: author.trim(), rating, comment: comment.trim() });
      setAuthor('');
      setRating(5);
      setComment('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save review.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="review-form" onSubmit={handleSubmit} noValidate>
      <label>
        Name
        <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={80} />
      </label>
      <label>
        Rating
        <select value={rating} onChange={(e) => setRating(Number(e.target.value))}>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label>
        Comment
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={saving}>
        {saving ? 'Saving…' : 'Add review'}
      </button>
    </form>
  );
}
