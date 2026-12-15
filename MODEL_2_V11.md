# Model 2 V11: Shared interface and results

UI-only update to V10, including the shared researcher navigation and preserving unsaved workspace state when switching researcher tabs. No separate website is required. Start both services with `python model2/launch_local.py` and use `http://localhost:5173`. No change to scoring, model fitting, releases or certification decisions. Use fictional data only in this local prototype. The results interface does not display formulas; the methodology remains documented below.

## Reading the result

- Score given: per recording, 100 × mean(awarded points / applicable maximum points). Average recording scores equally. The reviewed benchmark score uses the same rule. These are scores assigned to the role-play performances, not facilitator test marks or probabilities of correctness.
- Benchmark agreement: per recording, 100 × matching applicable ratings / applicable ratings. Average across recordings equally. Raw match counts are shown separately and may yield a different pooled percentage when recordings have different numbers of applicable items.
- Credibility status: review needed if a configured flag is raised or the primary distance is outside the reference region; within reference range only when inside and no configured flags were triggered. If statistical calibration or the review policy is missing, show the missing evidence rather than a pass. All statuses still require human review. No threshold has been invented or validated.
- Prediction coverage: nominal coverage of the fixed-bank conformal region when estimable. This is marginal across exchangeable independent facilitator profiles, not the probability an individual score is correct. No calibrated credibility probability is available.

## Statistical methodology

Let x_vi and r_vi be the candidate and reviewed reference points for applicable item i on video v, m_vi the maximum, V the number of videos, n_v the number of applicable items, and e_vi = 100(x_vi-r_vi)/m_vi. The default RMS is D = sqrt((1/V) sum_v[(1/n_v) sum_i e_vi^2]). Equal-competency weighting is an alternative: average squared residuals within each category, average those category means per video, then average across videos and take the square root. The practical policy's RMS limit refers to the equal-item distance; see the frozen plan for details. The reference radius is the k-th smallest independent calibration distance, k = ceil((N+1)c), for nominal coverage c and N independent comparable calibration profiles. It is unavailable when k>N. For c=.95, N>=19 is the mathematical minimum, not proof of sufficient precision. Expert-panel, recording and crossed bootstrap bands are exploratory sensitivity summaries, not coverage guarantees. The reference may be biased, and no actual company validation has been completed.

## Installation

Apply the single `ARTiculate_V11_Integrated.patch` to the existing V10 Git branch. This replaces all earlier V11 patches. Run `git apply --check ~/Downloads/ARTiculate_V11_Integrated.patch` and, if successful, `git apply ~/Downloads/ARTiculate_V11_Integrated.patch`. Refresh the application at `http://localhost:5173`. No additional dependencies or second frontend are required. Run `node --test tests/model2Result.test.js` for the score summary checks. The full React build requires the existing npm dependencies. Offline scoring forms remain separate files to preserve independent assessment; this is not a live shared-account deployment.

Design: existing ARTiculate logo, navy palette and typography, compact tabs and table/summary patterns inspired by GOV.UK Design System (https://design-system.service.gov.uk/components/tabs/ and https://design-system.service.gov.uk/components/summary-list/). Instructions reduced to necessary labels, independent-scoring and synthetic-data safeguards.
