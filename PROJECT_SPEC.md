# Operation Dead Drop · Trust without headquarters

**Can rescue robots avoid counting one faulty report as several confirmations while their central network is down?** The intended user is a rescue robotics engineer testing fleet coordination before field trials.

[CC1](https://www.ncsc.gov.uk/collection/problem-book/cross-cutting/cc1-build-system-trust) asks how to build trustworthy systems. Test a specific claim about source integrity and local evidence. [CP6](https://www.ncsc.gov.uk/collection/problem-book/cyber-physical/cp6-build-resilience) asks about resilience across interdependent systems. Test what continues after losing central dispatch. Both goals use the same experiment.

## First playable scenario

1. Two identical simulated rescue teams search a fictional underground facility. Both receive the same map, starting positions, faulty observation, communication radius and timed controls. Each robot retains its synthetic raw readings locally.
2. Cut HQ. Direct exchanges still occur in range. At a marked local checkpoint a robot can leave a signed report for another visitor to collect later. No remote access to the cache. A robot with no contact uses only its current knowledge.
3. A reports that a clear corridor is blocked. B and C relay A's report. D and E independently report clear. A sixth robot receives these five messages. Counting senders gives 3 blocked against 2 clear. Counting origins gives 1 blocked against 2 clear. Show the actual delivery history and resulting route selection.
4. Change range or disable a robot and replay. With too little evidence the robot must be able to defer. Never force a winning outcome. A local obstacle check still governs movement.

## Security boundary

Model an unreliable authorised sensor, repeated or stale reports, modified messages and a passive observer of simulated traffic. Separate message authenticity from truth. Keep raw data local, sign derived statements and encrypt delivery to authorised peers. A receiver sees the derived vote. Session setup assumes trusted identities. A single browser process simulates isolation. It cannot protect against a hostile host. Private voting, MPC, resistance to colluding majorities and physical rescue certification are outside v1. Do not advertise those properties.

## Success test

Run the paired case with and without faults, HQ loss and a partition. Report wrong decisions, unresolved decisions, unique cells visited and transmissions separately. Compare both policies on the same delivered trace first. Then allow feedback from movement and report divergent paths. Show one failure case, such as two sources sharing the same faulty sensor input. Ground truth is reserved for scoring and simulated sensing. All data is fictional. Follow [the contract](ARCHITECTURE.md).
