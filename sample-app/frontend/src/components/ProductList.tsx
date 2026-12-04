import { useCallback, useEffect, useState } from 'react';
import { listProducts } from '../api/client';
import type { Product } from '../types';
import { ProductCard } from './ProductCard';
import { ProductDetails } from './ProductDetails';

export function ProductList() {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setProducts(await listProducts(search));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load products.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = products.find((p) => p.id === selectedId);

  return (
    <>
      <input
        type="search"
        aria-label="Search products"
        placeholder="Search products…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {loading && <p>Loading…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && products.length === 0 && <p>No products found.</p>}
      <div className="grid">
        {products.map((p) => (
          <ProductCard key={p.id} product={p} onSelect={(product) => setSelectedId(product.id)} />
        ))}
      </div>
      {selected && (
        <ProductDetails key={selected.id} product={selected} onClose={() => setSelectedId(null)} onReviewAdded={load} />
      )}
    </>
  );
}
