"""Planning diagnostics for a fixed split-conformal order-statistic threshold.
The continuous iid model is a planning idealization, not a validated coverage claim.
"""
from math import exp, fsum, lgamma, log, log1p, ceil
from multidimensional import qradius


def prob_coverage_at_least(n,k,p):
    """P(F(q_k)>=p)=P(Bin(n,p)<=k-1), iid continuous scores only."""
    if not 1<=k<=n or not 0<=p<=1: raise ValueError('Invalid order statistic or target coverage')
    if p==0: return 1.
    if p==1: return 0.
    terms=[lgamma(n+1)-lgamma(j+1)-lgamma(n-j+1)+j*log(p)+(n-j)*log1p(-p) for j in range(k)]
    top=max(terms)
    return min(1.,exp(top)*fsum(exp(t-top) for t in terms))


def lower_coverage_bound(n,k,confidence=.95):
    if not 0<confidence<1: raise ValueError('Confidence must be in (0,1)')
    lo,hi=0.,1.
    for _ in range(55):
        m=(lo+hi)/2
        if prob_coverage_at_least(n,k,m)>=confidence: lo=m
        else: hi=m
    return (lo+hi)/2


def stability(scores,coverage):
    q,k=qradius(scores,coverage); n=len(scores)
    result={'n_profiles':n,'rank':k,'radius':q,'minimum_profiles_for_nonvacuous_region':max(1,ceil(coverage/(1-coverage)-1e-10)),'leave_one_profile_out':None,'iid_continuous_planning_only':None}
    if q is None: return result
    # One profile is one whole rater. Withhold rather than counting their videos as independent.
    ordered=sorted(scores); jk,rank=qradius(ordered[:-1],coverage)
    if jk is not None:
        # Removing the largest or smallest bounds all leave-one-out order statistics.
        result['leave_one_profile_out']={'min_radius':jk,'max_radius':qradius(ordered[1:],coverage)[0],'n_with_finite_radius':n,'note':'Sensitivity, not a confidence interval.'}
    else: result['leave_one_profile_out']={'min_radius':None,'max_radius':None,'n_with_finite_radius':0,'note':'Removing a single profile makes the region unavailable.'}
    result['iid_continuous_planning_only']={'expected_coverage':k/(n+1),'probability_realized_coverage_at_least_nominal':prob_coverage_at_least(n,k,coverage),'lower_95pct_coverage_bound':lower_coverage_bound(n,k),'assumptions':'IID continuous profile scores from the same population, frozen reference/protocol. Actual binary data have ties; selection and dependence can invalidate this calculation as a coverage estimate.'}
    return result
