"""Seeded synthetic stress test, not evidence for ARTiculate. Fixed training and calibration per repeat."""
import numpy as np
from run_v3 import save
from multidimensional import qradius


def simulate(repeats=300,seed=714):
    rng=np.random.default_rng(seed); p=12; nv=6; ncal=20; ntest=100
    results=[]
    # Binary scoring: all test raters see same fixed reference vector; errors have correlated groups.
    # Independent synthetic rater profiles, shared latent tendency across their videos.
    base=np.tile(np.arange(p)%2,(nv,1)); sign=1-2*base
    def draw(n,kind='ordinary'):
        rate=np.clip(rng.beta(2,18,size=(n,1,1)),.005,.5)
        errors=rng.random((n,nv,p))<rate
        if kind!='independent':
            g=rng.random((n,nv,1))<(.12 if kind!='common_shift' else .40)
            errors[:,:,:3]|=g
        if kind=='rare_shift': errors[:,:,8]|=rng.random((n,nv))<.55
        return errors*sign
    for nfit in (3,10,30):
        acc={m:[] for m in ('rms','mae','regularized')}; conditions=[]
        for _ in range(repeats):
            d=draw(nfit).reshape(-1,p); M=d.T@d/len(d); S=.5*M+.5*max(np.trace(M)/p,.01)*np.eye(p); P=np.linalg.inv(S); conditions.append([np.linalg.matrix_rank(M),np.linalg.cond(S)])
            def metrics(x):
                return [np.sqrt(np.mean(x*x,axis=(1,2))),np.mean(abs(x),axis=(1,2)),np.sqrt(np.mean(np.einsum('nvi,ij,nvj->nv',x,P,x)/p,axis=1))]
            c=metrics(draw(ncal)); normal=metrics(draw(ntest)); rare=metrics(draw(ntest,'rare_shift')); common=metrics(draw(ntest,'common_shift'))
            for j,m in enumerate(acc):
                q,_=qradius(c[j],.95); acc[m].append([np.mean(normal[j]<=q+1e-12),np.mean(rare[j]>q+1e-12),np.mean(common[j]>q+1e-12)])
        for m,x in acc.items():
            a=np.array(x); results.append({'development_raters':nfit,'metric':m,'ordinary_coverage':float(a[:,0].mean()),'rare_shift_flag_rate':float(a[:,1].mean()),'common_shift_flag_rate':float(a[:,2].mean()),'mean_raw_rank':float(np.mean(conditions,axis=0)[0]),'mean_regularized_condition':float(np.mean(conditions,axis=0)[1]),'coverage_between_run_sd':float(a[:,0].std(ddof=1))})
    return {'seed':seed,'repeats':repeats,'n_signals':p,'videos_per_profile':nv,'independent_calibration_raters':ncal,'test_raters_per_condition_per_repeat':ntest,'results':results,'limitations':'Synthetic binary case only; fixed reference, no adjudication error, arbitrary effect sizes and distributions. Coverage marginal under ordinary exchangeability. Rare/common shifts are constructed alternatives, not actual incompetence; no empirical model selection. Fit matrix uses equal exposure, so pooled second moment equals equal-rater estimate.'}
if __name__=='__main__': save('v5_simulation_SYNTHETIC.json',simulate())
