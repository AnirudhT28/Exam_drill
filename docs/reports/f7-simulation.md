# F7 simulation results

Written by `npm run simulate`; do not edit. Seed 20261223, 200 students in each of 20 cases, the same students for all four strategies. The rules, denominators and marks were fixed first, in [the protocol](f7-protocol.md), which ends with what was corrected since. Simulated students are stated rules, not people.

## Marks

| Mark | What | Cases passed | Result |
| --- | --- | --- | --- |
| 1 | identified within 6 blocks on the topic | 2/11 | **Fail** |
| 2a | mastery in fewer blocks than the fixed set | 10/11 | **Fail** |
| 2b | no more blocks than the fixed set | 1/1 | Pass |
| 3a | false declarations with nothing left to chance | 12/12 | Pass |
| 3b | false declarations when guessing | 6/6 | Pass |
| 4 | mastery in fewer blocks than the fixed set at 70% diagnosis | 7/7 | Pass |

| Mark | Case | Count | Needed | Result |
| --- | --- | --- | --- | --- |
| 1 | method | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | setup | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | slip | 155/200 (77.5%) | at least 180 | **Fail** |
| 1 | slip half the time | 116/200 (58.0%) | at least 180 | **Fail** |
| 1 | prerequisite | 200/200 (100.0%) | at least 180 | Pass |
| 1 | two weaknesses | 122/200 (61.0%) | at least 180 | **Fail** |
| 1 | method, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | setup, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | slip, guessing | 150/200 (75.0%) | at least 180 | **Fail** |
| 1 | prerequisite, guessing | 197/200 (98.5%) | at least 180 | Pass |
| 1 | two weaknesses, guessing | 111/200 (55.5%) | at least 180 | **Fail** |
| 2a | method | 200/200 (100.0%) | at least 180 | Pass |
| 2a | setup | 200/200 (100.0%) | at least 180 | Pass |
| 2a | slip | 200/200 (100.0%) | at least 180 | Pass |
| 2a | slip half the time | 171/200 (85.5%) | at least 180 | **Fail** |
| 2a | prerequisite | 200/200 (100.0%) | at least 180 | Pass |
| 2a | two weaknesses | 200/200 (100.0%) | at least 180 | Pass |
| 2a | method, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | setup, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | slip, guessing | 199/200 (99.5%) | at least 180 | Pass |
| 2a | prerequisite, guessing | 200/200 (100.0%) | at least 180 | Pass |
| 2a | two weaknesses, guessing | 200/200 (100.0%) | at least 180 | Pass |
| 2b | no weakness | 200/200 (100.0%) | at least 200 | Pass |
| 3a | no weakness | 0/2400 (0.0%) | 0 | Pass |
| 3a | method | 0/2400 (0.0%) | 0 | Pass |
| 3a | setup | 0/2400 (0.0%) | 0 | Pass |
| 3a | slip | 0/2400 (0.0%) | 0 | Pass |
| 3a | prerequisite | 0/2400 (0.0%) | 0 | Pass |
| 3a | two weaknesses | 0/2400 (0.0%) | 0 | Pass |
| 3a | method, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | setup, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | slip, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | prerequisite, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | two weaknesses, 70% diagnosis | 0/2400 (0.0%) | 0 | Pass |
| 3a | one weakness, always misdiagnosed | 0/2400 (0.0%) | 0 | Pass |
| 3b | method, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | setup, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | slip, guessing | 2/2400 (0.1%) | at most 120 | Pass |
| 3b | prerequisite, guessing | 0/2400 (0.0%) | at most 120 | Pass |
| 3b | two weaknesses, guessing | 3/2400 (0.1%) | at most 120 | Pass |
| 3b | two weaknesses, 70% diagnosis, guessing | 3/2400 (0.1%) | at most 120 | Pass |
| 4 | method, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | setup, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | slip, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | slip half the time, 70% diagnosis | 171/200 (85.5%) | at least 150 | Pass |
| 4 | prerequisite, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | two weaknesses, 70% diagnosis | 200/200 (100.0%) | at least 150 | Pass |
| 4 | two weaknesses, 70% diagnosis, guessing | 200/200 (100.0%) | at least 150 | Pass |

## Blocks to mastery

Median / 90th percentile / runs not completed in 480 blocks.

| Case | Different students | Adaptive | Fixed | Random | Previous |
| --- | --- | --- | --- | --- | --- |
| no weakness | 1 | 36 / 36 / 0 | 36 / 36 / 0 | 82 / 105 / 0 | 36 / 36 / 0 |
| method | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| setup | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip half the time | 36 | 39 / 41 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | 80 / 115 / 0 |
| prerequisite | 53 | 39 / 40 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | 64 / 77 / 0 |
| two weaknesses | 200 | 42 / 44 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | 93 / 117 / 0 |
| method, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| setup, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| slip, guessing | 36 | 40 / 42 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | 92 / 117 / 0 |
| prerequisite, guessing | 53 | 39 / 41 / 0 | 65 / 79 / 0 | 93 / 126 / 0 | 64 / 77 / 0 |
| two weaknesses, guessing | 200 | 42 / 45 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | 93 / 119 / 0 |
| method, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| setup, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | 91 / 116 / 0 |
| slip half the time, 70% diagnosis | 36 | 39 / 42 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | 80 / 115 / 0 |
| prerequisite, 70% diagnosis | 53 | 40 / 41 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | 64 / 77 / 0 |
| two weaknesses, 70% diagnosis | 200 | 43 / 46 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | 93 / 117 / 0 |
| one weakness, always misdiagnosed | 114 | 41 / 44 / 0 | 85 / 114 / 0 | 107 / 147 / 0 | 85 / 113 / 0 |
| two weaknesses, 70% diagnosis, guessing | 200 | 44 / 47 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | 93 / 119 / 0 |

Student by student, adaptive took fewer / equal / more blocks, or neither completed.

| Case | Against fixed | Against random | Against previous |
| --- | --- | --- | --- |
| no weakness | 0 / 200 / 0 / 0 | 200 / 0 / 0 / 0 | 0 / 200 / 0 / 0 |
| method | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| setup | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip half the time | 171 / 29 / 0 / 0 | 200 / 0 / 0 / 0 | 172 / 28 / 0 / 0 |
| prerequisite | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| two weaknesses | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| method, guessing | 199 / 1 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| setup, guessing | 199 / 1 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip, guessing | 199 / 1 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| prerequisite, guessing | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| two weaknesses, guessing | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| method, 70% diagnosis | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| setup, 70% diagnosis | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip, 70% diagnosis | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip half the time, 70% diagnosis | 171 / 29 / 0 / 0 | 200 / 0 / 0 / 0 | 172 / 28 / 0 / 0 |
| prerequisite, 70% diagnosis | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| two weaknesses, 70% diagnosis | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| one weakness, always misdiagnosed | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| two weaknesses, 70% diagnosis, guessing | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |

## Identification

Students with every weakness flagged with its true cause within 6 blocks on its topic, counted from the start. The last three columns are for adaptive.

| Case | Adaptive | Fixed | Random | Previous | Counted from first contact | Median / 90th percentile on topic | Never identified |
| --- | --- | --- | --- | --- | --- | --- | --- |
| method | 155 | 200 | 159 | 200 | 200 | 3 / 7 | 0 |
| setup | 155 | 200 | 159 | 200 | 200 | 3 / 7 | 0 |
| slip | 155 | 200 | 159 | 200 | 200 | 3 / 7 | 0 |
| slip half the time | 116 | 126 | 105 | 121 | 156 | 5 / never | 28 |
| prerequisite | 200 | 200 | 200 | 200 | 200 | 1 / 4 | 0 |
| two weaknesses | 122 | 200 | 151 | 195 | 200 | 5 / 8 | 0 |
| method, guessing | 150 | 177 | 146 | 176 | 195 | 3 / 7 | 0 |
| setup, guessing | 150 | 177 | 146 | 176 | 195 | 3 / 7 | 0 |
| slip, guessing | 150 | 177 | 146 | 176 | 195 | 3 / 7 | 0 |
| prerequisite, guessing | 197 | 198 | 194 | 198 | 200 | 1 / 5 | 0 |
| two weaknesses, guessing | 111 | 172 | 132 | 160 | 192 | 5 / 10 | 0 |
| method, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| setup, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| slip, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| slip half the time, 70% diagnosis | 99 | 94 | 88 | 96 | 139 | 7 / never | 40 |
| prerequisite, 70% diagnosis | 195 | 193 | 186 | 197 | 200 | 2 / 5 | 0 |
| two weaknesses, 70% diagnosis | 112 | 150 | 113 | 146 | 196 | 6 / 10 | 3 |
| one weakness, always misdiagnosed | 0 | 0 | 0 | 0 | 0 | never / never | 200 |
| two weaknesses, 70% diagnosis, guessing | 93 | 116 | 89 | 110 | 179 | 7 / 12 | 7 |

## False declarations of mastery

False / all declarations. For adaptive also the share, the declarations on weak angles alone, and the students with at least one false one.

| Case | Adaptive | Share | On weak angles | Students | Fixed | Random | Previous |
| --- | --- | --- | --- | --- | --- | --- | --- |
| no weakness | 0/2400 | 0.0% | 0/0 (-) | 0 | 0/2400 | 0/2400 | 0/2400 |
| method | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| setup | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| slip | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| slip half the time | 40/2400 | 1.7% | 40/200 (20.0%) | 40 | 49/2400 | 32/2415 | 49/2400 |
| prerequisite | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| two weaknesses | 0/2400 | 0.0% | 0/515 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| method, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 3/2400 |
| setup, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 3/2400 |
| slip, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 3/2400 |
| prerequisite, guessing | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 1/2400 | 0/2400 | 1/2400 |
| two weaknesses, guessing | 3/2400 | 0.1% | 3/515 (0.6%) | 3 | 6/2404 | 4/2403 | 5/2403 |
| method, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| setup, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| slip, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| slip half the time, 70% diagnosis | 41/2400 | 1.7% | 41/200 (20.5%) | 41 | 49/2400 | 32/2415 | 49/2400 |
| prerequisite, 70% diagnosis | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| two weaknesses, 70% diagnosis | 0/2400 | 0.0% | 0/515 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| one weakness, always misdiagnosed | 0/2400 | 0.0% | 0/260 (0.0%) | 0 | 0/2400 | 0/2400 | 0/2400 |
| two weaknesses, 70% diagnosis, guessing | 3/2400 | 0.1% | 3/515 (0.6%) | 3 | 6/2404 | 4/2403 | 5/2403 |

## Blocks on angles the student already knew

Mean a student, and how many of those are beyond the 3 an angle that mastery takes.

| Case | Adaptive | Fixed | Random | Previous |
| --- | --- | --- | --- | --- |
| no weakness | 36.0 (0.0) | 36.0 (0.0) | 84.4 (48.4) | 36.0 (0.0) |
| method | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| setup | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| slip | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| slip half the time | 33.0 (0.0) | 70.7 (37.7) | 105.9 (72.9) | 70.8 (37.8) |
| prerequisite | 30.0 (0.0) | 55.1 (25.1) | 81.9 (51.9) | 53.3 (23.3) |
| two weaknesses | 28.3 (0.0) | 74.3 (46.0) | 99.1 (70.8) | 73.7 (45.4) |
| method, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 82.4 (49.4) |
| setup, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 82.4 (49.4) |
| slip, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 82.4 (49.4) |
| prerequisite, guessing | 30.0 (0.0) | 53.3 (23.3) | 81.1 (51.1) | 52.2 (22.2) |
| two weaknesses, guessing | 28.3 (0.0) | 74.9 (46.6) | 100.3 (72.0) | 74.5 (46.2) |
| method, 70% diagnosis | 33.2 (0.2) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| setup, 70% diagnosis | 33.2 (0.2) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| slip, 70% diagnosis | 33.3 (0.3) | 83.3 (50.3) | 108.5 (75.5) | 83.2 (50.2) |
| slip half the time, 70% diagnosis | 33.1 (0.1) | 70.7 (37.7) | 105.9 (72.9) | 70.8 (37.8) |
| prerequisite, 70% diagnosis | 30.1 (0.1) | 55.1 (25.1) | 81.9 (51.9) | 53.3 (23.3) |
| two weaknesses, 70% diagnosis | 28.6 (0.4) | 74.3 (46.0) | 99.1 (70.8) | 73.7 (45.4) |
| one weakness, always misdiagnosed | 32.9 (0.8) | 74.9 (42.8) | 100.4 (68.3) | 74.2 (42.1) |
| two weaknesses, 70% diagnosis, guessing | 28.6 (0.3) | 74.9 (46.6) | 100.3 (72.0) | 74.5 (46.2) |
