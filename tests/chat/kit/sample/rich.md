**Go to Lisbon in the last week of April, and take laptop B with you.** You then have mild days, one day in Sintra, and a machine that lasts a whole train ride. <small>Prices and weights are the ones from your list.</small>

## Four days in Lisbon

| Day | Morning | Afternoon | Evening | By foot | Tickets |
|---|---|---|---|---:|---:|
| Thu | Arrive, walk through Baixa | Castle of São Jorge | Dinner in Mouraria | 4 km | 17 € |
| Fri | Belém: tower and monastery | Along the Tagus | Fado in Alfama | 7 km | 33 € |
| Sat | Train to **Sintra** | Pena Palace | Late train back | 9 km | 20 € |
| Sun | Tiles museum | Fly home | | 3 km | 15 € |

> [!TIP]
> Buy the ticket for Pena Palace before you go. It names a time, and the good ones are gone early.

From the station Rossio the train to Sintra takes about 40 minutes. This is how to decide on Saturday morning:

```mermaid
%%{init: {"theme": "forest"}}%%
flowchart TD
    %% Saturday, before breakfast
    A[Look at the weather] --> B{Rain, or wind (over 50 km/h)?}
    B -->|no| C[Train to Sintra]
    B -->|yes| D["Oceanarium, then a long lunch"]:::quiet
    C --> E(Pena Palace<br/>by bus 434)
    E --> F([Back by 7 pm]);
    D --> F
    style A fill:#f9f,stroke:#333
    classDef quiet fill:#eee
    click C "https://www.cp.pt" "Trains"
```

What the days cost together, without the flight:

```mermaid
pie showData title Four days, 620 euros
    "Room" : 320
    "Food" : 170
    "Tickets" : 85
    "Trains and buses" : 45
```

It is warm enough to sit outside, and not yet hot:

```mermaid
xychart-beta
    title "Warmest hour of the day in Lisbon"
    x-axis [Jan, Feb, Mar, Apr, May, Jun, Jul, Aug, Sep, Oct, Nov, Dec]
    y-axis "°C" 0 --> 35
    bar [15, 16, 19, 20, 22, 26, 28, 28, 27, 23, 18, 15]
    line [15, 16, 19, 20, 22, 26, 28, 28, 27, 23, 18, 15]
```

### What to do before

- [x] Choose the week
- [ ] Book the room, **with free cancelling**
- [ ] Buy the ticket for Pena Palace
  - pick a time after 11 am
  - print it, or save it on the phone
- [ ] Look for the card Navegante at the first metro station

```mermaid
gantt
    title Until you leave
    dateFormat YYYY-MM-DD
    axisFormat %d %b
    section Book
    Room            :done, room, 2027-02-01, 3d
    Flight          :active, fly, after room, 5d
    Pena Palace     :pena, 2027-03-20, 1d
    section Pack
    Laptop and cable :crit, 2027-04-20, 1d
    You leave       :milestone, 2027-04-22, 0d
```

> [!WARNING]
> Tram 28 is full from morning to evening, and pickpockets know that too. Keep your bag in front of you.

### A little history

```mermaid
timeline
    title Lisbon in five dates
    section Old city
        1147 : Afonso Henriques takes the city
        1501 : Work on the monastery in Belém begins
        1755 : Earthquake, fire and flood on November 1
    section New city
        1966 : The bridge over the Tagus opens
        1974 : Carnation Revolution on April 25 : The bridge gets that name
```

## The three laptops

| | A | B | C |
|---|---:|---:|---:|
| Price | 899 € | 1,149 € | 1,749 € |
| Weight | 1.6 kg | 1.2 kg | 2.1 kg |
| Battery | <font color="red">6 h</font> | <font color="green">**15 h**</font> | <font color="orange">9 h</font> |
| Memory | 8 GB | 16 GB | 32 GB |
| Screen | 15.6″ | 13.6″ | 16″ |
| Good for | mail and films | travel, writing, photos | cutting films |

B weighs 400 g less than A and lasts <mark>more than twice as long</mark>. C is <font color="blue">the fastest</font>, but you would carry almost a kilogram more for work that you do <u>twice a year</u>.

> [!IMPORTANT]
> A has 8 GB of memory that can't be made larger later. For photos that is tight today already.

```mermaid
mindmap
  root((Which laptop))
    On the way
      Weight
      Battery
      Loud or quiet
    At home
      Screen
      Connections
    Money
      Price
      Years of use
```

How a day with laptop B looks to its battery:

```mermaid
stateDiagram-v2
    [*] --> Full
    Full --> InUse : lid opens
    InUse --> Asleep : lid closes
    Asleep --> InUse : lid opens
    InUse --> Empty : after 15 h
    Empty --> Full : 2 h at the cable
    Full --> [*]
    note right of Asleep : loses about 1 % a night
```

If you order it in a shop on the web, this is how the right to send it back works in the EU:

```mermaid
sequenceDiagram
    autonumber
    participant Y as You
    participant S as Shop
    Y->>S: Order
    S-->>Y: Laptop arrives
    Note over Y,S: 14 days to change your mind
    alt You keep it
        Y->>S: Nothing to do
    else You send it back
        Y->>S: Say so in writing
        S-->>Y: Money back
    end
```

This is what fits into a bag of 40 × 30 cm:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 330" role="img">
  <title>Two laptops in a bag</title>
  <defs><linearGradient id="skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8eef7"/><stop offset="1" stop-color="#cdd9ea"/></linearGradient></defs>
  <rect x="10" y="10" width="400" height="300" rx="14" fill="none" stroke="#333" stroke-width="2" stroke-dasharray="7 5"/>
  <rect x="24" y="24" width="304" height="215" rx="8" fill="url(#skin)" stroke="#27466e" stroke-width="2"/>
  <text x="176" y="138" font-size="18" text-anchor="middle" fill="#27466e">B: 30.4 × 21.5 cm</text>
  <g stroke="#a33" stroke-width="2" fill="none"><rect x="30" y="30" width="358" height="248" rx="8"/></g>
  <text x="376" y="266" font-size="16" text-anchor="end" fill="#a33">C: 35.8 × 24.8 cm</text>
  <text x="210" y="327" font-size="13" text-anchor="middle" fill="#555">The bag is dashed</text>
</svg>
```

### How I counted

The price per hour of battery is price ÷ hours: 899 ÷ 6 ≈ 150 € for A, and 1,149 ÷ 15 ≈ 77 € for B. If you like to try other numbers:

```python
laptops = {"A": (899, 6), "B": (1149, 15), "C": (1749, 9)}
for name, (price, hours) in laptops.items():
    print(f"{name}: {price / hours:.0f} € for each hour")   # <mark>stays a comment</mark>
```

> [!NOTE]
> The hours are what the makers say. In daily use count on about two thirds of them.

The colours in the table mean: <span style="color:#1a7f37">good</span>, <span style="color: rgb(188, 76, 0)">fair</span>, <font color="crimson">weak</font>. In my notes I also use <font color="yellow">yellow</font> for open questions, <font color="teal">teal</font> for places, <font color="purple">purple</font> for dates, <font color="pink">pink</font> for wishes and <font color="gray">gray</font> for what can wait.

1. Press <kbd>⌘</kbd> <kbd>,</kbd> to open the settings of the new Mac.
2. Turn on “Optimized Battery Charging”.
3. A battery of 52.6 Wh is far below the 100 Wh that airlines allow, so it may fly in your hand luggage.

A screen of 13.6″ has an area of about 540 cm<sup>2</sup>, and CO<sub>2</sub> for the flight there and back is roughly 0.5 t.<br>The train would be slower, but <span style="background-color: #fff3a3">a tenth of that</span>.

> “To travel is to live.”
> <small>Hans Christian Andersen</small>

---

Here is the same plan for the rooms. I am not sure about this one:

```mermaid
floorplan
    kitchen next to bath
    ??? -> 
```

<font color="orange">In April it can still rain, so take a light jacket with you.
