import { fireEvent, screen } from '@testing-library/react';

/**
 * Completes the Phase 1.5 Terms & Age Eligibility screen via real UI clicks
 * so full-App regression tests can proceed into Home and gameplay workflows.
 */
export function completeEligibilityInTest(): void {
  const ageCheckbox = screen.queryByTestId('eligibility-age-checkbox');
  const termsCheckbox = screen.queryByTestId('eligibility-terms-checkbox');
  const continueBtn = screen.queryByTestId('eligibility-continue-btn');
  if (ageCheckbox && termsCheckbox && continueBtn) {
    fireEvent.click(ageCheckbox);
    fireEvent.click(termsCheckbox);
    fireEvent.click(continueBtn);
  }
}
