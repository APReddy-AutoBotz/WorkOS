const enabledMode = page => page.locator('select[aria-label="Capture mode"]:enabled');
export const waitForWorkEditor = page => enabledMode(page).waitFor();

export async function openPreviousWorkWeek(page, url) {
  await page.goto(url);
  const unavailable = page.getByText('Work could not be loaded. Reload before editing.', {exact: true});
  await enabledMode(page).or(unavailable).waitFor();
  if (await unavailable.isVisible()) await page.getByRole('button', {name: 'Reload work', exact: true}).click();
  await waitForWorkEditor(page);
  await page.getByRole('button', {name: 'Previous week', exact: true}).click();
  await enabledMode(page).or(page.getByText(/^This week is (under review|approved)\. Hours are read-only\.$/)).waitFor();
}
