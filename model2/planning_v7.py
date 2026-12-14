"""Reproducible synthetic sample-size planning. Not ARTiculate findings or recommended thresholds."""
import numpy as np, json
from pathlib import Path
from math import comb


def simulate(seed=20261214,reps=20000):
    rng=np.random.default_rng(seed); coverage=[]
    # Naive empirical 95th percentile (including bootstrapped empirical quantiles) cannot exceed observed max.
    for n in (4,5,9,19,39):
        observed=rng.random((reps,n)); future=rng.random(reps); upper=np.quantile(observed,.95,axis=1)
        coverage.append({'n_experts':n,'ordered_resamples':n**n,'unique_panel_compositions':comb(2*n-1,n-1),'empirical_95_quantile_coverage':float(np.mean(future<=upper)),'sample_max_coverage':float(np.mean(future<=observed.max(1))),'theoretical_max_coverage':n/(n+1)})
    # Fixed hypothetical target rates; independent video draws conditional on rater type.
    # Each recording has 12 signals sharing a latent error propensity (beta-binomial).
    # Higher concentration means weaker within-video dependence. Two fixed scenarios balanced by alternating rows.
    outcomes=[]
    for concentration in (3,12,60):
        for p in (.08,.15,.22):
            # Use same simulations across video counts to make nested comparisons reproducible.
            scenario_shift=np.tile([-.025,.025],20); prob=np.clip(p+scenario_shift,.001,.999)
            latent=rng.beta(prob*concentration,(1-prob)*concentration,size=(reps,40)); mistakes=rng.binomial(12,latent)/12
            for nv in (4,6,8,12,16,24,40):
                rate=mistakes[:,:nv].mean(1)
                outcomes.append({'videos':nv,'true_mean_error':p,'within_video_concentration':concentration,'within_video_icc_approx':1/(concentration+1),'mean_observed_error':float(rate.mean()),'sd_observed_error':float(rate.std(ddof=1)), 'p_observed_error_at_most_15pct':float(np.mean(rate<=.15+1e-12)), 'p_observed_error_above_15pct':float(np.mean(rate>.15+1e-12))})
    return {'synthetic_only':True,'seed':seed,'repetitions':reps,'coverage_stress':coverage,'video_planning':outcomes,'assumptions':['Coverage experiment uses iid continuous uniform profile distances; any empirical-resample upper quantile cannot exceed the observed maximum.','Video study uses fixed illustrative error rates, 12 binary items, scenario mix 50/50, beta-binomial correlated item errors within each video, conditionally independent videos, perfect reviewed references, 15% illustrative mismatch tolerance.','No rater pool or reference uncertainty in video experiment; not a recommended number of videos or certification threshold. Repeated participants or clustered recordings would reduce information.']}
if __name__=='__main__': Path('v7_planning_SYNTHETIC.json').write_text(json.dumps(simulate(),indent=2))
