import { useState } from 'react';
import { ProductList } from './components/ProductList';
import { CategoryPage } from './components/CategoryPage';

export function App() {
  const [activeTab, setActiveTab] = useState<'products' | 'categories'>('products');

  return (
    <main>
      <h1>Sample Shop</h1>
      <nav>
        <button type="button" onClick={() => setActiveTab('products')} disabled={activeTab === 'products'}>
          Products
        </button>
        <button type="button" onClick={() => setActiveTab('categories')} disabled={activeTab === 'categories'}>
          Categories
        </button>
      </nav>
      {activeTab === 'products' && <ProductList />}
      {activeTab === 'categories' && <CategoryPage />}
    </main>
  );
}
