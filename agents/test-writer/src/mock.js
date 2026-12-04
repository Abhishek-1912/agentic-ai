// A scripted "model" so the whole loop can be exercised with no API key and no network.
// Its first attempt contains a wrong assertion on purpose, so you can watch it fail and fix it.

const FIXTURES = {
  PricingService: (target) => {
    const className = target.testClass.split('.').at(-1);
    const file = (expected) => `package com.example.shop.pricing;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ${className} {

    private final PricingService service = new PricingService();

    @Test
    void appliesProductDiscount() {
        assertThat(service.finalUnitPrice(new BigDecimal("100.00"), 10)).isEqualByComparingTo("${expected}");
    }
}
`;
    return { wrong: file('80.00'), right: file('90.00') };
  },

  RatingStars: (target) => {
    const file = (expected) => `import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RatingStars } from '${target.importPath}';

describe('RatingStars', () => {
  it('says when there are no reviews', () => {
    render(<RatingStars rating={0} count={0} />);
    expect(screen.getByText('${expected}')).toBeInTheDocument();
  });
});
`;
    return { wrong: file('No ratings'), right: file('No reviews yet') };
  },
};

export function createMockModel(target) {
  let turn = 0;
  const fixture = FIXTURES[target.name]?.(target);
  return () => {
    const call = (name, args) => ({ toolCalls: [{ id: `mock-${turn}`, name, args }] });
    turn++;
    if (!fixture) return call('give_up', { reason: `Mock mode only knows ${Object.keys(FIXTURES).join(' and ')}.` });
    if (turn === 1) return call('read_file', { path: target.sourcePath });
    if (turn === 2) return call('write_file', { path: target.testPath, content: fixture.wrong });
    if (turn === 4) return call('write_file', { path: target.testPath, content: fixture.right });
    return call('run_tests', {});
  };
}
