import { useEffect, useState, FormEvent } from 'react';
import { listCategories, createCategory, listProducts } from '../api/client';
import type { Category, Product } from '../types';

export function CategoryPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [cats, prods] = await Promise.all([listCategories(), listProducts()]);
      setCategories(cats);
      setProducts(prods);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load categories.');
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await createCategory({ name: newName.trim() });
      setCategories((prev) => [...prev, created]);
      setNewName('');
      setError(null);
    } catch (e) {
      if (e instanceof Error) {
        setError(e.message);
      }
    }
  };

  return (
    <section>
      <h1>Categories</h1>
      <form onSubmit={handleSubmit} style={{ marginBottom: '1rem' }}>
        <input
          type="text"
          placeholder="New category name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <button type="submit">Add</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <ul>
        {categories.map((c) => (
          <li key={c.id}>{c.name}</li>
        ))}
      </ul>
      <h2>Products</h2>
      <ul>
        {products.map((p) => (
          <li key={p.id}>
            {p.name} – {p.category?.name ?? 'Uncategorized'}
          </li>
        ))}
      </ul>
    </section>
  );
}
