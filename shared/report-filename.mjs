export const brandedCsvFilename = (fileName, reportBrand = '') => {
  const prefix = String(reportBrand ?? '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '');
  return prefix ? prefix + '-' + fileName : fileName;
};
