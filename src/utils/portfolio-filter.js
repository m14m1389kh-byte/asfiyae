export function resolvePortfolioSize(mode, category, requestedSize = '') {
  if (!category || category === 'poster') return '';
  if (requestedSize) return requestedSize;
  return mode === 'works' ? 'vertical' : '';
}
