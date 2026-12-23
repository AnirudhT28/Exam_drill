# F7 simulation results

Written by `npm run simulate`; do not edit. Seed 20261223, 200 students in each of 20 cases, the same students for all four strategies. The rules, denominators and marks were fixed first, in [the protocol](f7-protocol.md). Simulated students are stated rules, not people.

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
| no weakness | 1 | 36 / 36 / 0 | 36 / 36 / 0 | 82 / 105 / 0 | >480 / >480 / 200 |
| method | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| setup | 36 | 39 / 40 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| slip | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| slip half the time | 36 | 39 / 41 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | >480 / >480 / 200 |
| prerequisite | 53 | 39 / 40 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | >480 / >480 / 200 |
| two weaknesses | 200 | 42 / 44 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | >480 / >480 / 200 |
| method, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | >480 / >480 / 200 |
| setup, guessing | 36 | 39 / 41 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | >480 / >480 / 200 |
| slip, guessing | 36 | 40 / 42 / 0 | 91 / 117 / 0 | 112 / 163 / 0 | >480 / >480 / 200 |
| prerequisite, guessing | 53 | 39 / 41 / 0 | 65 / 79 / 0 | 93 / 126 / 0 | >480 / >480 / 200 |
| two weaknesses, guessing | 200 | 42 / 45 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | >480 / >480 / 200 |
| method, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| setup, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| slip, 70% diagnosis | 36 | 40 / 42 / 0 | 91 / 116 / 0 | 110 / 163 / 0 | >480 / >480 / 200 |
| slip half the time, 70% diagnosis | 36 | 39 / 42 / 0 | 78 / 114 / 0 | 108 / 159 / 0 | >480 / >480 / 200 |
| prerequisite, 70% diagnosis | 53 | 40 / 41 / 0 | 66 / 79 / 0 | 95 / 125 / 0 | >480 / >480 / 200 |
| two weaknesses, 70% diagnosis | 200 | 43 / 46 / 0 | 93 / 117 / 0 | 120 / 170 / 0 | >480 / >480 / 200 |
| one weakness, always misdiagnosed | 114 | 41 / 44 / 0 | 85 / 114 / 0 | 107 / 147 / 0 | >480 / >480 / 200 |
| two weaknesses, 70% diagnosis, guessing | 200 | 44 / 47 / 0 | 94 / 119 / 0 | 122 / 172 / 0 | >480 / >480 / 200 |

Student by student, adaptive took fewer / equal / more blocks, or neither completed.

| Case | Against fixed | Against random | Against previous |
| --- | --- | --- | --- |
| no weakness | 0 / 200 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| method | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| setup | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
| slip half the time | 171 / 29 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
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
| slip half the time, 70% diagnosis | 171 / 29 / 0 / 0 | 200 / 0 / 0 / 0 | 200 / 0 / 0 / 0 |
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
| slip half the time | 116 | 126 | 105 | 114 | 156 | 5 / never | 28 |
| prerequisite | 200 | 200 | 200 | 200 | 200 | 1 / 4 | 0 |
| two weaknesses | 122 | 200 | 151 | 200 | 200 | 5 / 8 | 0 |
| method, guessing | 150 | 177 | 146 | 171 | 195 | 3 / 7 | 0 |
| setup, guessing | 150 | 177 | 146 | 171 | 195 | 3 / 7 | 0 |
| slip, guessing | 150 | 177 | 146 | 171 | 195 | 3 / 7 | 0 |
| prerequisite, guessing | 197 | 198 | 194 | 197 | 200 | 1 / 5 | 0 |
| two weaknesses, guessing | 111 | 172 | 132 | 156 | 192 | 5 / 10 | 0 |
| method, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| setup, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| slip, 70% diagnosis | 144 | 158 | 134 | 157 | 199 | 4 / 7 | 0 |
| slip half the time, 70% diagnosis | 99 | 94 | 88 | 90 | 139 | 7 / never | 40 |
| prerequisite, 70% diagnosis | 195 | 193 | 186 | 194 | 200 | 2 / 5 | 0 |
| two weaknesses, 70% diagnosis | 112 | 150 | 113 | 148 | 196 | 6 / 10 | 3 |
| one weakness, always misdiagnosed | 0 | 0 | 0 | 0 | 0 | never / never | 200 |
| two weaknesses, 70% diagnosis, guessing | 93 | 116 | 89 | 110 | 179 | 7 / 12 | 7 |

## False declarations of mastery

False / all declarations. For adaptive also the share, the declarations on weak angles alone, and the students with at least one false one.

| Case | Adaptive | Share | On weak angles | Students | Fixed | Random | Previous |
| --- | --- | --- | --- | --- | --- | --- | --- |
| no weakness | 0/2400 | 0.0% | 0/0 (-) | 0 | 0/2400 | 0/2400 | 0/1600 |
| method | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| setup | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| slip | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| slip half the time | 40/2400 | 1.7% | 40/200 (20.0%) | 40 | 49/2400 | 32/2415 | 11/1609 |
| prerequisite | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1644 |
| two weaknesses | 0/2400 | 0.0% | 0/515 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1647 |
| method, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 0/1600 |
| setup, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 0/1600 |
| slip, guessing | 2/2400 | 0.1% | 2/200 (1.0%) | 2 | 3/2400 | 1/2401 | 0/1600 |
| prerequisite, guessing | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 1/2400 | 0/2400 | 0/1621 |
| two weaknesses, guessing | 3/2400 | 0.1% | 3/515 (0.6%) | 3 | 6/2404 | 4/2403 | 1/1625 |
| method, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| setup, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| slip, 70% diagnosis | 0/2400 | 0.0% | 0/200 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1600 |
| slip half the time, 70% diagnosis | 41/2400 | 1.7% | 41/200 (20.5%) | 41 | 49/2400 | 32/2415 | 11/1609 |
| prerequisite, 70% diagnosis | 0/2400 | 0.0% | 0/400 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1644 |
| two weaknesses, 70% diagnosis | 0/2400 | 0.0% | 0/515 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1647 |
| one weakness, always misdiagnosed | 0/2400 | 0.0% | 0/260 (0.0%) | 0 | 0/2400 | 0/2400 | 0/1616 |
| two weaknesses, 70% diagnosis, guessing | 3/2400 | 0.1% | 3/515 (0.6%) | 3 | 6/2404 | 4/2403 | 1/1625 |

## Blocks on angles the student already knew

Mean a student, and how many of those are beyond the 3 an angle that mastery takes.

| Case | Adaptive | Fixed | Random | Previous |
| --- | --- | --- | --- | --- |
| no weakness | 36.0 (0.0) | 36.0 (0.0) | 84.4 (48.4) | 480.0 (452.0) |
| method | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| setup | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| slip | 33.0 (0.0) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| slip half the time | 33.0 (0.0) | 70.7 (37.7) | 105.9 (72.9) | 439.9 (414.0) |
| prerequisite | 30.0 (0.0) | 55.1 (25.1) | 81.9 (51.9) | 397.9 (373.4) |
| two weaknesses | 28.3 (0.0) | 74.3 (46.0) | 99.1 (70.8) | 378.5 (354.7) |
| method, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 439.8 (413.7) |
| setup, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 439.8 (413.7) |
| slip, guessing | 33.0 (0.0) | 82.4 (49.4) | 109.0 (76.0) | 439.8 (413.7) |
| prerequisite, guessing | 30.0 (0.0) | 53.3 (23.3) | 81.1 (51.1) | 398.3 (374.0) |
| two weaknesses, guessing | 28.3 (0.0) | 74.9 (46.6) | 100.3 (72.0) | 379.1 (355.8) |
| method, 70% diagnosis | 33.2 (0.2) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| setup, 70% diagnosis | 33.2 (0.2) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| slip, 70% diagnosis | 33.3 (0.3) | 83.3 (50.3) | 108.5 (75.5) | 439.8 (413.5) |
| slip half the time, 70% diagnosis | 33.1 (0.1) | 70.7 (37.7) | 105.9 (72.9) | 439.9 (414.0) |
| prerequisite, 70% diagnosis | 30.1 (0.1) | 55.1 (25.1) | 81.9 (51.9) | 397.9 (373.4) |
| two weaknesses, 70% diagnosis | 28.6 (0.4) | 74.3 (46.0) | 99.1 (70.8) | 378.5 (354.7) |
| one weakness, always misdiagnosed | 32.9 (0.8) | 74.9 (42.8) | 100.4 (68.3) | 427.4 (401.6) |
| two weaknesses, 70% diagnosis, guessing | 28.6 (0.3) | 74.9 (46.6) | 100.3 (72.0) | 379.1 (355.8) |
