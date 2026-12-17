"""Generate the three illustrative SIR games. Run with Python 3 and NumPy."""
import os
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
import json
from pathlib import Path

import numpy as np


def kernel(grid, center, deviation):
    """Three-point noise quadrature followed by linear interpolation on one axis."""
    if len(grid) == 1:
        return np.ones((*center.shape, 1))
    out = np.zeros((*center.shape, len(grid)))
    for z, weight in [(-np.sqrt(3), 1/6), (0, 2/3), (np.sqrt(3), 1/6)]:
        index = (center + z * deviation - grid[0]) / (grid[1] - grid[0])
        index = index.clip(0, len(grid)-1)
        out += weight * np.maximum(1 - abs(index[..., None] - np.arange(len(grid))), 0)
    assert np.allclose(out.sum(-1), 1)
    return out


def minimize(value, transition, cost, axis):
    shape = np.moveaxis(value, axis, 0).shape
    flat = np.moveaxis(value, axis, 0).reshape(shape[0], -1)
    candidates = transition @ flat + cost[:, None, None]
    actions = candidates.argmin(0).astype(np.uint8)
    return tuple(np.moveaxis(v.reshape(shape), 0, axis)
                 for v in (candidates.min(0), actions))


def push(mass, transition, action, axis):
    """Transpose the chosen transition rows without forming a 3D transition matrix."""
    moved = np.moveaxis(mass, axis, 0)
    flat = moved.reshape(len(moved), -1)
    if np.isscalar(action):
        result = transition[action].T @ flat
    else:
        # Group by action and origin cell; each column is a different pair of other states.
        choices = np.moveaxis(action, axis, 0).reshape(flat.shape)
        result = np.zeros_like(flat)
        for i in range(len(moved)):
            rows = transition[:, i, :]
            active = rows.any(0)
            result[active] += (rows[:, active][choices[i]] * flat[i, :, None]).T
    return np.moveaxis(result.reshape(moved.shape), 0, axis)


class Game:
    def __init__(self, stage, dt=0.5, ny=81, n=13):
        self.stage, self.dt = stage, dt
        self.steps = round(100 / dt)
        self.y = np.linspace(-2, 2, ny)
        self.p = np.linspace(0, 1, n if stage == 3 else 1)
        self.a = np.linspace(0, 1, n if stage >= 2 else 1)
        self.u = np.linspace(-.2, .2, 41)
        self.v = np.linspace(0, 1, 21 if stage == 3 else 1)
        self.zero = len(self.u)//2
        self.u[self.zero] = 0
        self.shape = (ny, len(self.p), len(self.a))
        self.x = np.exp(self.y)
        y, p, a = np.ix_(self.y, self.p, self.a)
        self.infectivity = np.exp(y) * (1-.45*p)
        self.susceptibility = np.exp(y) * (1-.7*p)
        self.cost = dt * (y*y/2 + .1*p*p/2)
        self.concern = dt * .14*a*self.susceptibility
        self.recovery = -np.expm1(-dt/7)
        decay = np.exp(-dt/7)
        self.ky = kernel(self.y, decay*self.y + 7*(1-decay)*self.u[:, None],
                         .13*np.sqrt(3.5*(1-decay**2)))
        self.kp = kernel(self.p, self.p + dt*(self.v[:, None]-self.p)/5,
                         .09*np.sqrt(dt*self.p*(1-self.p)))
        self.initial = np.zeros((3, *self.shape))
        self.initial[:, ny//2, 0, 0] = [.99, .01, 0]

    def awareness(self, prevalence):
        a = self.a
        return kernel(a, a + self.dt*(prevalence/(prevalence+.05)-a)/9,
                      .14*np.sqrt(self.dt*a*(1-a)))

    def infection(self, pressure):
        return -np.expm1(-.28*self.dt*pressure*self.susceptibility)

    def fields(self, mass):
        return mass[1].sum(), (mass[1]*self.infectivity).sum()

    def backward(self, fields):
        """Forward order: health jump, activity, protection, awareness. Reverse for values."""
        policy = np.zeros((self.steps, 2, *self.shape), dtype=np.uint8)
        s = np.zeros(self.shape)
        # I and R values are independent of awareness in the absence of control.
        r = np.zeros((*self.shape[:2], 1))
        i = r + 4.9
        for t in reversed(range(self.steps)):
            prevalence, pressure = fields[t]
            s = s @ self.awareness(prevalence).T
            s, policy[t, 1] = minimize(s, self.kp, self.dt*.32*self.v**2/2, 1)
            s, policy[t, 0] = minimize(s, self.ky, self.dt*25*self.u**2/2, 0)
            s += self.cost + self.concern
            r, i = [self.cost + (self.ky[self.zero] @ (v[..., 0] @ self.kp[0].T))[..., None]
                    for v in (r, i)]
            i += .7*self.dt
            s += self.infection(pressure)*(i-s)
            i += self.recovery*(r-i)
        return policy

    def forward(self, policy=None, record=False):
        mass = self.initial.copy()
        fields = [self.fields(mass)]
        frames, means, history = [mass], [], [mass.sum((1, 2, 3))]
        for t in range(self.steps):
            prevalence, pressure = fields[-1]
            u, v = (self.zero, 0) if policy is None else policy[t]
            s, i, r = mass
            infected = s*self.infection(pressure)
            after = np.stack([s-infected, i*(1-self.recovery)+infected, r+i*self.recovery])
            mid = push(after[0], self.ky, u, 0)
            if record:
                means.append([(after[0]*self.u[u]).sum()/after[0].sum(),
                              (mid*self.v[v]).sum()/mid.sum()])
            moved = [push(mid, self.kp, v, 1)]
            for other in after[1:]:
                moved.append(push(push(other, self.ky, self.zero, 0), self.kp, 0, 1))
            mass = np.stack(moved) @ self.awareness(prevalence)
            fields.append(self.fields(mass))
            history.append(mass.sum((1, 2, 3)))
            if (t+1) % round(1/self.dt) == 0:
                frames.append(mass)
            assert mass.min() >= 0 and abs(mass.sum()-1) < 1e-10
        history = np.array(history)
        assert np.all(np.diff(history[:, 0]) <= 1e-12) and np.all(np.diff(history[:, 2]) >= -1e-12)
        return np.array(fields), np.array(frames), np.array(means), history

    def solve(self):
        fields, baseline, _, uncontrolled = self.forward()
        for it in range(1, 61):
            policy = self.backward(fields)
            generated, frames, means, history = self.forward(policy, True)
            residual = abs(generated-fields).max()
            print(f"Stage {self.stage}, iteration {it}: {residual:.3g}", flush=True)
            if residual < 5e-5:
                break
            fields += .35*(generated-fields)
        else:
            raise RuntimeError("No fixed point within tolerance")
        return baseline, uncontrolled, frames, history, policy, generated, means, it, residual

    def paths(self, policy, fields, peak):
        """Sample the same split transition as the mass solve, starting in S."""
        size = 512
        rng = np.random.default_rng(19)
        y = np.full(size, len(self.y)//2)
        p, a, h = np.zeros((3, size), int)
        indices = [(y, p, a, h)]

        def draw(rows):
            cdf = rows.cumsum(1)
            cdf[:, -1] = 1
            return (cdf < rng.random((size, 1))).sum(1)

        for t, (prev, pressure) in enumerate(fields[:-1]):
            jump = rng.random(size)
            h = h + (((h == 0) & (jump < self.infection(pressure)[y, p, 0])) |
                     ((h == 1) & (jump < self.recovery)))
            u = np.where(h == 0, policy[t, 0, y, p, a], self.zero)
            y = draw(self.ky[u, y])
            v = np.where(h == 0, policy[t, 1, y, p, a], 0)
            p = draw(self.kp[v, p])
            a = draw(self.awareness(prev)[a])
            indices.append((y, p, a, h))

        y, p, a, h = np.array(indices).transpose(1, 2, 0)
        onset = (h == 1).argmax(1)*self.dt
        selected = [int(np.flatnonzero(h[:, -1] == 0)[0])]
        for target in (peak-12, peak, peak+15):
            valid = np.flatnonzero(((h == 1).sum(1)*self.dt >= 4) & ~np.isin(np.arange(size), selected))
            selected.append(valid[np.argmin(abs(onset[valid]-target))])
        selected.extend(rng.choice(np.setdiff1d(np.arange(size), selected), 4, replace=False))
        return [dict(exposure=self.x[y[j]], awareness=self.a[a[j]], protection=self.p[p[j]],
                     health=h[j]) for j in selected]

    def summary(self, frames, history):
        shares = frames.sum((2, 3, 4))
        return dict(shares=shares, peak=[float(history[:, 1].argmax()*self.dt), history[:, 1].max()],
                    everInfected=1-shares[-1, 0],
                    activity=frames[:, 0].sum((2, 3)) @ self.x/shares[:, 0])

    def export(self):
        base, unc, f, h, policy, fields, means, it, err = self.solve()
        eq = self.summary(f, h)
        daily = policy[::round(1/self.dt)]
        mid = len(self.y)//2
        keep = (self.x >= .44) & (self.x <= 1.86)
        levels = [0] if self.stage == 1 else [len(self.a)//4, 3*len(self.a)//4]
        # Collapse the two tails into the outermost displayed activity bins.
        bins = np.arange(-20, 21)
        group = np.eye(len(bins))[np.clip(np.arange(len(self.y))-mid+20, 0, 40)]
        edges = np.exp((np.arange(-20, 22)-.5)*(self.y[1]-self.y[0]))
        hist = dict(exposure=dict(edges=edges, mass=f.sum((3, 4)) @ group))
        pairs = []
        s = f[:, 0] / eq["shares"][:, 0, None, None, None]
        assert np.allclose(s.sum((1, 2, 3)), 1)

        def pair(x, y, joint, label, collapse=False):
            ex = joint.sum(2) @ x
            ey = joint.sum(1) @ y
            dx = x - ex[:, None]
            dy = y - ey[:, None]
            cov = (joint * dx[:, :, None] * dy[:, None, :]).sum((1, 2))
            denom = np.sqrt((joint.sum(2)*dx**2).sum(1) * (joint.sum(1)*dy**2).sum(1))
            corr = [c/d if d > 1e-12 else None for c, d in zip(cov, denom)]
            assert all(r is None or abs(r) <= 1+1e-10 for r in corr)
            image = group.T @ joint if collapse else joint
            assert np.allclose(image.sum((1, 2)), 1)
            pairs.append(dict(label=label, corr=corr, joint=image))

        result = dict(stage=self.stage, dt=self.dt, iterations=it, residual=err,
                      grid=self.shape[:self.stage] if self.stage != 2 else (len(self.y), len(self.a)),
                      base=self.summary(base, unc), eq=eq, paths=self.paths(policy, fields, eq["peak"][0]),
                      hist=hist, pairs=pairs, meanControl=means[:, 0], policyExposure=self.x[keep],
                      dailyPolicy=[self.u[daily[:, 0, keep, 0, level]] for level in levels])
        if self.stage >= 2:
            edges01 = np.r_[0, (self.a[1:]+self.a[:-1])/2, 1]
            hist["awareness"] = dict(edges=edges01, mass=f.sum((2, 3)))
            result["meanAwareness"] = f.sum((1, 2, 3)) @ self.a
            prev = eq["shares"][:, 1]
            result["signal"] = prev/(prev+.05)
            pair(self.x, self.a, s.sum(2), "Exposure / awareness", True)
        if self.stage == 3:
            hist["protection"] = dict(edges=edges01, mass=f.sum((2, 4)))
            result.update(meanTarget=means[:, 1], meanProtection=s.sum((1, 3)) @ self.p,
                          policyProtection=self.p,
                          dailyTarget=[self.v[daily[:, 1, mid, :, level]] for level in levels])
            pair(self.x, self.p, s.sum(3), "Exposure / protection", True)
            pair(self.a, self.p, s.sum(1).transpose(0, 2, 1), "Awareness / protection")
        for item in hist.values():
            assert np.allclose(item["mass"].sum(-1), eq["shares"])
        print("Peak, ever infected:", eq["peak"], eq["everInfected"], flush=True)
        return result


def serialize(value):
    if isinstance(value, np.ndarray):
        return value.round(7).tolist()
    raise TypeError(type(value))


if __name__ == "__main__":
    runs = [Game(stage).export() for stage in (1, 2, 3)]
    assert all(np.allclose(run["base"]["shares"], runs[0]["base"]["shares"]) for run in runs)
    output = json.dumps(runs, separators=(",", ":"), default=serialize, allow_nan=False)
    Path(__file__).with_name("data.js").write_text("window.EPIDEMIC_RUNS=" + output + ";\n", encoding="utf-8")

