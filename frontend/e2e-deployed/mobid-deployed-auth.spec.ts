import { expect, test } from '@playwright/test';

test.describe('Authentication validation and production safety', () => {
  test('Blank, malformed, and invalid login attempts remain safe', async ({ page }) => {
    const authRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/auth\//.test(new URL(request.url()).pathname)) {
        authRequests.push(request.url());
      }
    });

    await page.goto('/');

    // 1. Open Profile and navigate to Login / Register without modifying deployed data.
    await page.getByRole('tab', { name: 'Profile' }).click();
    await page.getByRole('button', { name: 'Login / Register' }).click();

    // 2. Verify blank login is disabled and no auth request is sent.
    const loginButton = page.getByRole('button', { name: 'Login', exact: true });
    await expect(loginButton).toBeDisabled();
    expect(authRequests).toHaveLength(0);

    // 3. Inspect blank registration fields without submitting or creating an account.
    await page.getByRole('button', { name: 'Sign Up' }).click();
    await expect(page.getByRole('textbox', { name: 'Full Name' })).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Email Address' })).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Password' })).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Create Account' })).toBeDisabled();
    expect(authRequests).toHaveLength(0);

    // 4. Verify malformed email with a blank password cannot submit a login request.
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await page.getByRole('textbox', { name: 'Email Address' }).fill('not-an-email');
    await expect(loginButton).toBeDisabled();
    expect(authRequests).toHaveLength(0);

    // 5. Submit exactly one fake invalid-domain login and verify only its expected unauthorized response.
    await page.getByRole('textbox', { name: 'Email Address' }).fill('mobid-test-nonexistent@example.invalid');
    await page.getByRole('textbox', { name: 'Password' }).fill('Fake-Only-Password-947');
    const loginResponsePromise = page.waitForResponse((response) => {
      const request = response.request();
      return request.method() === 'POST' && /\/auth\/login$/.test(new URL(response.url()).pathname);
    });
    await loginButton.click();
    const loginResponse = await loginResponsePromise;

    expect(loginResponse.status()).toBe(401);
    await expect(page.getByRole('alert')).toHaveText('Invalid email or password.');
    await expect(page).toHaveURL(/\/auth$/);
    expect(authRequests).toHaveLength(1);
  });
});
