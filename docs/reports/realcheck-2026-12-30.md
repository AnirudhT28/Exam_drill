# Real-model check

Ran to the end.

- Started 2026-12-29T23:52:25.126Z, ended 2026-12-29T23:56:54.305Z. Model: claude-opus-5-5.
- Requests sent: 48. Charged by the replies' own token counts: $0.799. The most it can have cost: $0.799 of the $5.000 budget.
- $1 of the budget is kept back from everything but the judge, so the rest of the check ends before the budget does.

## 1. The angle map

- Angles built: 18, of which 12 match one of the 12 hand-written ones.
- Reference parts put on the matching angle: 24 of 30.
- Hand-written prerequisite links found: 6 of 9. Missing: growth-periods needs successive-changes; best-within-limits needs build-quadratic; total-chance needs without-replacement. Extra: Single equivalent percentage change (no counterpart) needs successive-changes; Rate for a shorter period (no counterpart) needs successive-changes; First whole period reaching a target (no counterpart) needs solve-time; First whole period reaching a target (no counterpart) needs Rate for a shorter period (no counterpart); Meaning of the fixed part (no counterpart) needs fixed-part; Turning point inside the range (no counterpart) needs build-quadratic; best-within-limits needs Area from a fixed fence length (no counterpart); best-within-limits needs Turning point inside the range (no counterpart).

| Question type | Built angle | Description | Parts | Hand-written angle |
| --- | --- | --- | --- | --- |
| Price after percentage changes | Chaining successive percentage changes | Multiply the factors of successive percentage rises and cuts, each applied to the new amount, to find the overall result. | 2 | successive-changes |
| Price after percentage changes | Single equivalent percentage change | Convert the product of several change factors back into one overall percentage rise or fall. | 1 | – |
| Price after percentage changes | Reversing a percentage change | Find the original amount by dividing the final amount by the change factor or factors, not by subtracting the percentage of the final amount. | 3 | reverse-percentage |
| Amount growing at a compound rate | Counting growth periods | Divide the elapsed time by the length of one growth period, then multiply the start by the factor raised to that number of periods. | 1 | growth-periods |
| Amount growing at a compound rate | Solving for time with logarithms | Divide the target by the start, then take logarithms to bring down the unknown exponent and convert periods back to time units. | 1 | solve-time |
| Amount growing at a compound rate | Rate for a shorter period | Turn a yearly rate added monthly into a monthly factor 1 + r/1200 and count the exponent in months. | 1 | – |
| Amount growing at a compound rate | First whole period reaching a target | Solve for the number of periods with logarithms and round up to the first whole period at which the target is met. | 1 | – |
| Straight-line rule from a situation | Rate from two readings | Find the rate of change as the change in output divided by the change in input from two given data points, keeping the sign. | 3 | rate-from-two-points |
| Straight-line rule from a situation | Fixed part from rate and a point | Work back from one reading and the rate to the value at input zero, giving the fixed part or the full rule y = fixed part + rate × x. | 3 | fixed-part |
| Straight-line rule from a situation | Meaning of the fixed part | Interpret the fixed part in context as the value at input zero, the part that does not depend on the input. | 1 | – |
| Best value of a quadratic | Takings from a linear demand | Writes the sales as a straight-line rule in the price and multiplies by the price to get a quadratic for the takings. | 1 | build-quadratic |
| Best value of a quadratic | Area from a fixed fence length | Uses the fixed fence length to write the remaining side in terms of x and forms the area as a quadratic in x alone. | 1 | – |
| Best value of a quadratic | Turning point inside the range | Finds the input that gives the largest value of x(b - ax) at b/(2a) and checks that it lies within the allowed inputs. | 1 | – |
| Best value of a quadratic | Turning point outside the range | When the turning point is not allowed, chooses the allowed endpoint nearest to it, because the quadratic only rises or only falls across the allowed range. | 2 | best-within-limits |
| Several draws from one container | Ordered draws without replacement | Find the chance of a given sequence of draws by multiplying probabilities that update as each item is kept out. | 2 | without-replacement |
| Several draws from one container | At least one via complement | Find the chance of at least one of a type by subtracting the chance of none, worked out without replacement, from 1. | 2 | at-least-one |
| Working back from an observed result | Total chance across branches | Find the overall chance of an outcome by multiplying along each branch of a two-stage tree and adding the branches that give the outcome. | 2 | total-chance |
| Working back from an observed result | Reversing the condition | Given an observed result, find the chance of a particular cause by dividing that cause's joint branch chance by the total chance of the result. | 2 | reverse-condition |

## 2. Why a part was missed

- Causes that match: 19 of 20 cases run (20 written).
- No usable result: 0.
- Missing earlier angle named, where the cause matched: 3 of 3.

| Case | Part | Student's answer | What they typed | Cause by hand | Cause given | Confident | Mistake, or what went wrong | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| method-1 | larkmoor-2031:2 (b) | 40 | half a percent a month and it needs to go up 20 percent, so 20 over 0.5 is 40 months | method | method | yes | treats the growth as a straight line | match |
| method-2 | larkmoor-2032:5 (b) | 2/5 | wasn't sure what you do for at least one so I used the chance of drawing a winner, 4 out of 10 | method | method | yes | Did not know to find the chance of at least one by subtracting the chance of none from 1, and gave the single-draw chance of a winner instead. | match |
| method-3 | larkmoor-2032:1 (a) | It is 5% higher | minus 20 plus 25 is plus 5 | method | method | yes | adds the percentages | match |
| method-4 | larkmoor-2031:6 (b) | 0.8 | it says 80% for leaking valves so I read it off, didn't know there was anything to work out | method | method | yes | gives the chance of the result given the group | match |
| setup-1 | larkmoor-2031:4 (a) | x(40 - x) | area is width times length, and I took the wall side as 40 minus x | setup | setup | yes | Took the side along the wall as the total fence minus one of the sides meeting the wall, forgetting there are two such sides. | match |
| setup-2 | larkmoor-2031:6 (a) | 0.85 | leaking ones that alarm plus sound ones that alarm, 0.8 + 0.05 | setup | setup | yes | adds the rates without weighting them | match |
| setup-3 | larkmoor-2031:2 (a) | 2000(1.005)^{3} | the monthly factor is 1.005 and it is 3 years so to the power 3 | setup | setup | yes | counts years when the factor is for a month | match |
| setup-4 | larkmoor-2032:4 (a) | $p(40 - 10p)$ | takings are price times sales, and sales are 40 minus 10 for every crown | setup | prerequisite | yes | takes the sales at 2 crowns as the sales at price zero | different |
| slip-1 | larkmoor-2032:3 (b) | 64 - 4t | it loses 4 a minute so at the start it had 54 + 12 which is 64 | slip | slip | yes | Correctly found the starting amount by adding back the amount lost, but made an addition error when computing the sum. | match |
| slip-2 | larkmoor-2032:2 (a) | 24 | 20 days is 4 doublings so 3 times 2^4, 2^4 is 8, 24 | slip | slip | yes | Evaluated a power incorrectly, computing it as one fewer factor than required, after correctly setting up the growth calculation. | match |
| slip-3 | larkmoor-2031:3 (b) | 9 | 4 kg at 3 each is 12, and 19 take away 12 is 9 | slip | slip | yes | Correctly found the mass part of the charge but made a subtraction error when removing it from the reading. | match |
| slip-4 | larkmoor-2032:3 (a) | 4 | – | slip | slip | no | drops the sign of a falling quantity | match |
| prerequisite-1 | larkmoor-2031:6 (b) | 0.08 | I know you divide by the chance of any alarm but I don't know how you get that total, so I stopped at 0.08 | prerequisite | prerequisite | yes | Could not find the total chance of the observed result by adding its chance over every group, so stopped at the joint chance without dividing. | match |
| prerequisite-2 | larkmoor-2031:4 (b) | 8 | I know to check the turning point against the limit of 8 but I can't write the area using x, so I had nothing to put 8 into | prerequisite | prerequisite | yes | Could not use the linear constraint to write the area as a product in one variable, so had no expression to evaluate at the allowed end. | match |
| prerequisite-3 | larkmoor-2031:3 (b) | 19 | you take off what the mass adds, but I never learned how to get the cost per kilo from two crates so I left it at 19 | prerequisite | prerequisite | yes | Could not find the constant rate from two readings, so could not remove the input's contribution and left the first reading as the fixed part. | match |
| misread-1 | larkmoor-2031:2 (b) | 3.05 | got the time in years, didn't notice it asked for whole months | misread | misread | yes | Gave the time in years instead of the number of whole periods the question asked for. | match |
| misread-2 | larkmoor-2032:6 (b) | 0.3 | I thought it asked for the old machine so I did 0.012 over 0.04 | misread | misread | yes | Read the question as asking about the other group, so applied the right division to the wrong group's share of the result. | match |
| misread-3 | larkmoor-2032:5 (a) | 1/30 | I read it as all three winning, 4/10 x 3/9 x 2/8 | misread | misread | yes | Read the requested outcome as every draw being the winning kind, instead of the stated mix of winning and non-winning draws. | match |
| unknown-1 | larkmoor-2032:8 (b) | 30 | not sure, just guessed | unknown | unknown | no | – | match |
| unknown-2 | larkmoor-2032:7 (a) | 28 | ran out of time | unknown | unknown | no | – | match |

## 3. A question for each purpose

- Written and passed by the checks and the separate solver: 6 of 6.
- The blind judge picked the logged mistake for 4 of 6.
- Wrong picks: 1 the other mistake of the same angle, 1 a mistake of another angle, 0 none of the four.
- What to hold that against: picking blindly is right 1 in 4. Two of the four choices are on the question's own angle, so a judge that can tell only the angle, and not the mistake, is right 1 in 2.
- Whatever the score, it does not show that a question targets the logged mistake rather than its angle. Read the questions below to judge that.

### recognise: served

Angle: successive-changes. Logged mistake (method): adds the percentages.

Blind judge: picked "adds the percentages", which is the logged mistake.

Its reason: Every part offers an additive trap: 1+0.30−0.30 in (a), 1.40 in (b), and the customer's claimed 35% off in (c), so a student who adds percentages would most likely show that mistake.

It was offered: A. adds the percentages; B. takes the percentage of the final amount; C. applies only the first change; D. uses the yearly rate for every month.


#### Try 1: served


The market stalls on Larkmoor change their prices several times a year. All prices are in crowns. In each part you are asked only for the method, not for a final price.

**(a)** A coat's price is raised by $30\%$ in October, and the new price is then cut by $30\%$ in January. Which expression gives the January price as a multiple of the price before October?

1. $1.30 \times 0.70$ (key)
2. $1 + 0.30 - 0.30$ (mistake: Adds the percentages, as if both changes were taken of the original price.)
3. $1.30 \div 0.70$ (mistake: Divides by the factor for the cut instead of multiplying by it.)
4. $0.30 \times 0.70$ (mistake: Multiplies a percentage by a factor instead of multiplying the two factors.)

Answer: $1.30 \times 0.70$

Steps:

- A rise of $30\%$ multiplies the price by $1 + 30/100 = 1.30$.
- A cut of $30\%$ multiplies by $1 - 30/100 = 0.70$.
- The cut is taken of the October price, not the original, so it acts on the new amount.
- Changes made one after another combine by multiplying the factors: $1.30 \times 0.70$.

**(b)** A lamp's price rises by $20\%$, and then rises again by $20\%$ of the new price. Which single factor turns the original price into the final price?

1. $1.40$ (mistake: Adds the percentages, ignoring that the second rise is taken of a larger amount.)
2. $1.20^{2}$ (key)
3. $2 \times 1.20$ (mistake: Doubles the factor instead of applying it twice.)
4. $1 + 0.20 \times 0.20$ (mistake: Multiplies the percentages together instead of the factors.)

Answer: $1.20^{2}$

Steps:

- Each rise of $20\%$ multiplies the current price by $1.20$.
- The second rise is taken of the new price, so it multiplies the result of the first rise.
- The overall factor is $1.20 \times 1.20 = 1.20^{2}$.

**(c)** A stall offers $25\%$ off a rug, then a further $10\%$ off the reduced price. A customer says this is the same as $35\%$ off. Without working out any price, write down the calculation that gives the overall factor, and explain why the customer's method is wrong.

Answer: The overall factor is $0.75 \times 0.90$. The second $10\%$ is taken of the already reduced price, not of the original price, so the two percentages are of different amounts and cannot be added. Each discount multiplies the current price by its factor, so the factors must be multiplied.

Steps:

- The $25\%$ discount multiplies the price by $1 - 25/100 = 0.75$.
- The $10\%$ discount multiplies the reduced price by $1 - 10/100 = 0.90$.
- Because the second discount acts on the new amount, the factors multiply: $0.75 \times 0.90$.
- Adding $25\%$ and $10\%$ treats both as percentages of the original price, which is false for the second discount.

### setup: served

Angle: total-chance. Logged mistake (setup): adds the rates without weighting them.

Blind judge: picked "adds the rates without weighting them", which is the logged mistake.

Its reason: Part (a) offers the unweighted sum 0.04 + 0.10 + 0.05 directly as a choice, so a student who adds the rates without weighting them is almost certain to show it, whereas part (b) splits between several possible errors.

It was offered: A. counts only the group of interest; B. gives the joint chance without dividing; C. gives the chance of the result given the group; D. adds the rates without weighting them.


#### Try 1: served


A café buys all its loaves from three bakeries. Bakery $A$ supplies $50\%$ of the loaves, bakery $B$ supplies $30\%$ and bakery $C$ supplies the rest. Of the loaves from $A$, $4\%$ are stale; from $B$, $10\%$ are stale; from $C$, $5\%$ are stale. A loaf is picked at random.

**((a))** Which expression gives the probability that the loaf picked is stale?

1. $0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05$ (key)
2. $0.04 + 0.10 + 0.05$ (mistake: Adds the three stale rates without weighting each by the share of loaves its bakery supplies.)
3. $\dfrac{0.04 + 0.10 + 0.05}{3}$ (mistake: Averages the stale rates equally, as if each bakery supplied the same share of loaves.)
4. $(0.5 \times 0.04) \times (0.3 \times 0.10) \times (0.2 \times 0.05)$ (mistake: Multiplies across the branches instead of adding them.)

Answer: $0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05$

Steps:

- Bakery $C$ supplies $1 - 0.5 - 0.3 = 0.2$ of the loaves.
- A stale loaf can come from $A$, $B$ or $C$, so there are three branches ending in 'stale'.
- Along each branch, multiply the bakery's share by its stale rate: $0.5 \times 0.04$, $0.3 \times 0.10$, $0.2 \times 0.05$.
- Add across the three branches: $P(\text{stale}) = 0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05$ (which equals $0.06$).

**((b))** The loaf picked is found to be stale. Write down an expression, using the numbers given, for the probability that it came from bakery $B$. Do not evaluate it.

Answer: $\dfrac{0.3 \times 0.10}{0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05}$

Steps:

- We want $P(B \text{ given stale}) = \dfrac{P(B \text{ and stale})}{P(\text{stale})}$.
- $P(B \text{ and stale}) = 0.3 \times 0.10$, along the $B$ branch.
- $P(\text{stale})$ is the total over all three bakeries, each weighted by its share: $0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05$.
- So the expression is $\dfrac{0.3 \times 0.10}{0.5 \times 0.04 + 0.3 \times 0.10 + 0.2 \times 0.05}$.

### check: served

Angle: rate-from-two-points. Logged mistake (slip): drops the sign of a falling quantity.

Blind judge: picked "drops the sign of a falling quantity", which is the logged mistake.

Its reason: The rate is (17−26)/(8−2) = −1.5 cm/h, and with a falling quantity the unsigned distractor 1.5 is offered first, so a student who drops the sign is caught directly. Distractors for C (−2/3) and D (26 in part b) are also plausible, so B is only narrowly the best fit.

It was offered: A. reads the fixed part as a rate; B. drops the sign of a falling quantity; C. divides the input change by the output change; D. takes the first reading as the fixed part.


#### Try 1: served


A candle burns down at a steady rate. Its height is $26$ cm $2$ hours after it is lit and $17$ cm $8$ hours after it is lit.

**(a)** What is the rate of change of the candle's height, in cm per hour?

1. $1.5$ (mistake: drops the sign of a falling quantity)
2. $-\frac{2}{3}$ (mistake: divides the change in input by the change in output)
3. $-1.5$ (key)
4. $-9$ (mistake: uses the change in height without dividing by the change in time)

Answer: $-1.5$

Steps:

- Change in height: $17 - 26 = -9$ cm.
- Change in time: $8 - 2 = 6$ hours.
- Rate $= \frac{-9}{6} = -1.5$ cm per hour; it is negative because the height falls.

**(b)** How tall was the candle, in cm, at the moment it was lit?

Answer: 29 cm

Steps:

- The rate is $-1.5$ cm per hour, from $\frac{17-26}{8-2}$.
- Write $h = c - 1.5t$ and use $h = 26$ at $t = 2$: $26 = c - 3$.
- So $c = 29$ cm, the height at $t = 0$.

### stepback: served

Angle: growth-periods. Logged mistake (setup): counts years when the factor is for a month.

Blind judge: picked "gives the number of periods as if it were the time", which is not the logged mistake but one of another angle.

Its reason: The quarterly rate is 2%, so part (a) gives 5000·1.02^10 ≈ 6095 kroner, and part (b) needs 10 periods; the choice '10 years' directly traps a student who reports the number of quarters as if it were the time in years.

It was offered: A. treats the growth as a straight line; B. gives the number of periods as if it were the time; C. uses the yearly rate for every month; D. counts years when the factor is for a month.


#### Try 1: served


A savings account holds 5000 kroner. It earns interest at $8\%$ a year, added every quarter (every $3$ months) at one quarter of the yearly rate. Nothing is paid in or taken out.

**((a))** How much is in the account, in kroner, after $30$ months? Give your answer to the nearest krone.

Answer: 6095 kroner

Steps:

- The rate for one quarter is $8\% \div 4 = 2\%$, so the factor per quarter is $1.02$.
- $30$ months is $30 \div 3 = 10$ quarters.
- Amount $= 5000(1.02)^{10}$.
- $(1.02)^{10} \approx 1.218994$, so the amount is $5000 \times 1.218994 \approx 6095$ kroner.

**((b))** How long does it take until the account first holds at least 6000 kroner?

1. $9$ quarters (mistake: Solves $(1.02)^n = 1.2$ to get $n \approx 9.2$ and rounds down, so the account has not yet reached 6000 kroner.)
2. $10$ quarters (key)
3. $3$ quarters (mistake: Uses the yearly rate as the rate per quarter, solving $(1.08)^n \ge 1.2$ to get $n \approx 2.4$, rounded up to $3$.)
4. $10$ years (mistake: Counts the periods as years even though the factor $1.02$ is for a quarter.)

Answer: $10$ quarters

Steps:

- The factor per quarter is $1 + 2/100 = 1.02$.
- Need $5000(1.02)^n \ge 6000$, so $(1.02)^n \ge 1.2$.
- Take logarithms: $n \ge \dfrac{\ln 1.2}{\ln 1.02} \approx \dfrac{0.1823}{0.0198} \approx 9.21$.
- Here $n$ counts quarters, because the factor $1.02$ is for one quarter; interest is only added at the end of each quarter, so the smallest whole number is $n = 10$.
- Check: $5000(1.02)^9 \approx 5975 < 6000$ and $5000(1.02)^{10} \approx 6095 \ge 6000$.

### variation: served

Angle: best-within-limits. Logged mistake (misread): gives the best output when the best input is asked.

Blind judge: picked "gives the turning point although it is not allowed", which is not the logged mistake but the other one of the same angle.

Its reason: Takings are p(460 − 20p), whose turning point is p = 11.5, outside the allowed range of 6 to 10, so part (b) offers 11.5 directly as the tempting answer when the correct price is the endpoint 10.

It was offered: A. gives the best output when the best input is asked; B. keeps one factor fixed while the other varies; C. gives the turning point although it is not allowed; D. writes the linked quantity and forgets to multiply.


#### Try 1: served


A ferry company sells $300$ tickets a day at $8$ crowns each. Every rise of $1$ crown in the price loses $20$ ticket sales a day, and the sales follow a straight line. A regulator allows the price $p$, in crowns, to be any value from $6$ to $10$.

**((a))** Write the day's takings, in crowns, in terms of $p$ only.

Answer: $p(460 - 20p)$

Steps:

- The rate is $\frac{-20}{1} = -20$ tickets per crown.
- Tickets sold $= 300 - 20(p - 8) = 460 - 20p$.
- Takings $=$ price $\times$ tickets $= p(460 - 20p)$.

**((b))** Within the regulator's limits, which price, in crowns, gives the largest takings?

1. $11.5$ (mistake: ignores the limits on the input and uses the turning point $\frac{460}{2 \times 20} = 11.5$)
2. $10$ (key)
3. $2600$ (mistake: gives the best output (the takings $10 \times 260 = 2600$) when the best input is asked)
4. $6$ (mistake: assumes the takings fall as the price rises, so picks the lowest allowed price)

Answer: $10$

Steps:

- Takings $= p(460 - 20p)$ is largest at $p = \frac{460}{2 \times 20} = 11.5$.
- The allowed prices are $6 \le p \le 10$, so $11.5$ is not allowed.
- Below $11.5$ the takings rise as $p$ rises, so the best allowed price is the nearest end, $p = 10$.

**((c))** The regulator now allows any price from $6$ to $14$ crowns. State the best price and the largest takings, and justify your answer.

Answer: The best price is $11.5$ crowns. The takings $p(460 - 20p)$ are largest at $p = \frac{460}{40} = 11.5$, which now lies inside $6 \le p \le 14$, so it is allowed. The largest takings are $11.5 \times (460 - 230) = 11.5 \times 230 = 2645$ crowns.

Steps:

- The turning point is $p = \frac{460}{2 \times 20} = 11.5$.
- $11.5$ lies between $6$ and $14$, so it is allowed.
- Tickets sold $= 460 - 20 \times 11.5 = 230$.
- Takings $= 11.5 \times 230 = 2645$ crowns.

### recheck: served

Angle: without-replacement. Logged mistake (method): uses the first draw's chance for every draw.

Blind judge: picked "uses the first draw's chance for every draw", which is the logged mistake.

Its reason: Using the first draw's probability for every draw gives 0.75 × 0.75 × 0.25 ≈ 0.141 in part (a) and 1 − (3/4)³ = 37/64 in part (b), which is a listed choice, so this mistake shows in both parts. Giving the chance of none (21/55) only matches a choice in part (b), and exactly one (27/55) does not appear at all.

It was offered: A. gives the chance of none; B. reduces the total but not the count of the drawn kind; C. gives the chance of exactly one; D. uses the first draw's chance for every draw.


#### Try 1: served


A box holds $12$ light bulbs, $3$ of them faulty. Three bulbs are taken at random, one after the other, and none is put back.

**(a)** What is the probability that the first two bulbs are good and the third is faulty? Give your answer as a decimal.

Answer: 0.1636

Steps:

- There are $9$ good bulbs and $3$ faulty bulbs, $12$ in total.
- First bulb good: $\frac{9}{12}$.
- Second bulb good, with $8$ good bulbs left out of $11$: $\frac{8}{11}$.
- Third bulb faulty, with $3$ faulty bulbs left out of $10$: $\frac{3}{10}$.
- Multiply: $\frac{9}{12} \times \frac{8}{11} \times \frac{3}{10} = \frac{216}{1320} = \frac{9}{55} \approx 0.1636$.

**(b)** What is the probability that at least one of the three bulbs is faulty?

1. $\frac{21}{55}$ (mistake: Finds the probability that no bulb is faulty but forgets to subtract it from $1$.)
2. $\frac{37}{64}$ (mistake: Uses the first draw's chance $\frac{9}{12}$ for every draw, as if bulbs were put back: $1 - \left(\frac{3}{4}\right)^3$.)
3. $\frac{34}{55}$ (key)
4. $\frac{219}{220}$ (mistake: Subtracts the probability that all three are faulty, $\frac{3}{12} \times \frac{2}{11} \times \frac{1}{10}$, instead of the probability that none is faulty.)

Answer: $\frac{34}{55}$

Steps:

- The opposite of at least one faulty is that all three bulbs are good.
- P(all good) $= \frac{9}{12} \times \frac{8}{11} \times \frac{7}{10} = \frac{504}{1320} = \frac{21}{55}$.
- P(at least one faulty) $= 1 - \frac{21}{55} = \frac{34}{55}$.

## Spend by step

| Step | Requests | Input tokens | Output tokens | Dollars charged | Booked at worst, charge not known |
| --- | --- | --- | --- | --- | --- |
| angles | 6 | 24885 | 4297 | $0.185 | $0.000 |
| diagnose | 20 | 30165 | 1333 | $0.147 | $0.000 |
| generate | 6 | 14261 | 12416 | $0.305 | $0.000 |
| verify | 6 | 7397 | 2751 | $0.085 | $0.000 |
| judge | 10 | 7237 | 2375 | $0.076 | $0.000 |

## How this was measured, and what it does not show

- The course, its papers and the students are made up. Every request used the app's own code; output was capped lower than in the app for the map and the solver.
- A built angle matches a hand-written one when they share the most reference parts. A link through a third angle counts as missing or extra, though it may be as good.
- Causes are compared with one person's reading of 20 cases, one request each. A few cases more or less right mean nothing by themselves.
- The blind judge is the same model as the writer, in a separate request, with four mistakes to choose from, two of them on the question's angle: a blind guess is right 1 in 4, and one that knows only the angle 1 in 2. It saw neither the purpose, the logged mistake as such, nor the key.
- It does not show how the model reads real students or real papers, or whether any of this helps anyone learn.
