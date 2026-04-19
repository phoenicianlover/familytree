// Placeholder family data — the Ashworth family, 1870s to present
// Edit this file to replace with your own family data.

window.FAMILY_DATA = {
  family: {
    surname: "Ashworth",
    origin: "Yorkshire, England → New England, USA",
    motto: "Crescit sub pondere virtus — virtue grows under weight.",
    crest: "A sprig of oak over three silver acorns on a sage field."
  },
  // Each person: id, name, birth, death (null if living), photo (or null), role,
  // bio (short), narrative (longer), parents [ids], spouse id, children ids
  people: {
    p1: {
      id: "p1", name: "Elias Ashworth", birth: 1847, death: 1919,
      gen: 1, role: "Patriarch · Shipwright",
      place: "Whitby, England",
      initials: "EA", color: "#8a6f3b",
      bio: "Emigrated from Whitby in 1871 with little but a carpenter's kit and a letter of introduction.",
      narrative: "Elias crossed the Atlantic at twenty-four, carrying his father's chisels wrapped in oilcloth. He built fishing skiffs on the Massachusetts coast, then, in his forties, taught himself draughtsmanship by candlelight. The firm he founded — Ashworth & Sons — still operates on a quieter stretch of the same harbor.",
      parents: [], spouse: "p2", children: ["p3", "p4", "p5"]
    },
    p2: {
      id: "p2", name: "Margaret Holloway", birth: 1852, death: 1931,
      gen: 1, role: "Matriarch · Botanist",
      place: "Salem, Massachusetts",
      initials: "MH", color: "#6b7a4f",
      bio: "Kept extensive herbariums still held by the Peabody Essex Museum.",
      narrative: "Margaret pressed over three thousand specimens in her lifetime. She corresponded with Asa Gray about New England ferns and taught her daughters the Latin names of every plant within a morning's walk of the house.",
      parents: [], spouse: "p1", children: ["p3", "p4", "p5"]
    },
    p3: {
      id: "p3", name: "Thomas Ashworth", birth: 1878, death: 1942,
      gen: 2, role: "Eldest son · Architect",
      place: "Boston, Massachusetts",
      initials: "TA", color: "#7a5a3c",
      bio: "Designed libraries and small civic buildings in the Shingle style.",
      narrative: "Thomas had his father's patience with timber and his mother's eye for arrangement. He never married; his drawings fill twelve flat files at the Athenaeum.",
      parents: ["p1", "p2"], spouse: null, children: []
    },
    p4: {
      id: "p4", name: "Cora Ashworth", birth: 1881, death: 1968,
      gen: 2, role: "Middle child · Suffragist",
      place: "Boston, Massachusetts",
      initials: "CA", color: "#9a7a4a",
      bio: "Organizer, essayist, later a columnist for the Boston Herald.",
      narrative: "Cora marched in Washington in 1913 and kept the sash. Her grandchildren remember a woman who refused to be called 'Mrs.' anything and who took her coffee black, standing at the window.",
      parents: ["p1", "p2"], spouse: "p6", children: ["p8", "p9"]
    },
    p5: {
      id: "p5", name: "Henry Ashworth", birth: 1885, death: 1917,
      gen: 2, role: "Youngest son",
      place: "Ypres, Belgium",
      initials: "HA", color: "#5a6a4a",
      bio: "Lost at Passchendaele. A letter home survives, quoted often at gatherings.",
      narrative: "Henry was twenty when he enlisted and thirty-two when he fell. His last letter described the color of the sky and asked after his mother's greenhouse. The envelope, creased soft, is kept in a cedar box.",
      parents: ["p1", "p2"], spouse: null, children: []
    },
    p6: {
      id: "p6", name: "Daniel Whitfield", birth: 1879, death: 1955,
      gen: 2, role: "Cora's husband · Physician",
      place: "Boston, Massachusetts",
      initials: "DW", color: "#6a5a3a",
      bio: "Practiced pediatrics in the North End for forty-one years.",
      narrative: "Daniel came to the Ashworths through a shared interest in public health. He and Cora disagreed on most things, loudly and affectionately, for fifty-two years.",
      parents: [], spouse: "p4", children: ["p8", "p9"]
    },
    p8: {
      id: "p8", name: "Iris Whitfield", birth: 1908, death: 1994,
      gen: 3, role: "Painter",
      place: "Provincetown, Massachusetts",
      initials: "IW", color: "#8a5a4a",
      bio: "Associated with the late Provincetown school; three works at the MFA.",
      narrative: "Iris painted marshes. Nothing else — no portraits, no still lifes, no commissions she couldn't talk her way out of. Her studio at the end of a dirt lane had a single window facing east.",
      parents: ["p4", "p6"], spouse: "p10", children: ["p12", "p13"]
    },
    p9: {
      id: "p9", name: "Samuel Whitfield", birth: 1911, death: 1989,
      gen: 3, role: "Journalist",
      place: "Washington, D.C.",
      initials: "SW", color: "#5a4a3a",
      bio: "Covered the State Department for thirty years. Refused to fly.",
      narrative: "Sam crossed the country by rail forty-odd times. He wore the same felt hat from 1946 until it disintegrated in a Colorado rainstorm in 1978.",
      parents: ["p4", "p6"], spouse: "p11", children: ["p14"]
    },
    p10: {
      id: "p10", name: "Vincent Marlowe", birth: 1905, death: 1981,
      gen: 3, role: "Iris's husband · Boatwright",
      place: "Provincetown, Massachusetts",
      initials: "VM", color: "#4a5a6a",
      bio: "Built cat-rigged sailboats to a pattern he refused to write down.",
      narrative: "Vincent spoke rarely and laughed often. He and Iris lived in a shingled house that leaned two degrees toward the harbor.",
      parents: [], spouse: "p8", children: ["p12", "p13"]
    },
    p11: {
      id: "p11", name: "Eleanor Beck", birth: 1915, death: 2003,
      gen: 3, role: "Sam's wife · Translator",
      place: "Washington, D.C.",
      initials: "EB", color: "#7a6a5a",
      bio: "Translated from German, Dutch, and occasionally Frisian.",
      narrative: "Eleanor could read a page in one language and dictate it in another without looking up. She did the Sunday crossword in ink.",
      parents: [], spouse: "p9", children: ["p14"]
    },
    p12: {
      id: "p12", name: "Rose Marlowe", birth: 1938, death: null,
      gen: 4, role: "Cellist · retired",
      place: "Hudson Valley, New York",
      initials: "RM", color: "#9a6a5a",
      bio: "Principal cellist, Rochester Philharmonic, 1971–1998.",
      narrative: "Rose plays still, most mornings, a Bach suite before coffee. She says the second cello she owned — a student instrument from Prague — was the only one that ever sounded like her.",
      parents: ["p8", "p10"], spouse: "p15", children: ["p17", "p18"]
    },
    p13: {
      id: "p13", name: "August Marlowe", birth: 1942, death: 2020,
      gen: 4, role: "Marine biologist",
      place: "Woods Hole, Massachusetts",
      initials: "AM", color: "#3a5a6a",
      bio: "Studied eelgrass ecosystems for half a century.",
      narrative: "August kept a rowboat tied to the same piling for forty years. He was buried, at his request, with a tin of cinnamon drops in his breast pocket.",
      parents: ["p8", "p10"], spouse: null, children: []
    },
    p14: {
      id: "p14", name: "Clara Whitfield", birth: 1948, death: null,
      gen: 4, role: "Architect",
      place: "Portland, Oregon",
      initials: "CW", color: "#5a7a5a",
      bio: "Founding partner, Whitfield & Tran. Known for adaptive reuse projects.",
      narrative: "Clara left Boston at nineteen and returned only for funerals. She says the west coast taught her how light works. Her firm converts old mills and churches; she is sixty-eight and still does the site visits herself.",
      parents: ["p9", "p11"], spouse: "p16", children: ["p19"]
    },
    p15: {
      id: "p15", name: "Peter Lowe", birth: 1935, death: 2011,
      gen: 4, role: "Rose's husband · Luthier",
      place: "Hudson Valley, New York",
      initials: "PL", color: "#6a4a3a",
      bio: "Built violins and cellos in a converted dairy barn.",
      narrative: "Peter worked by daylight only. He made ninety-one instruments over his career and refused to number them.",
      parents: [], spouse: "p12", children: ["p17", "p18"]
    },
    p16: {
      id: "p16", name: "Minh Tran", birth: 1950, death: null,
      gen: 4, role: "Clara's husband · Urban planner",
      place: "Portland, Oregon",
      initials: "MT", color: "#4a6a5a",
      bio: "Specialist in transit-oriented development along the Pacific coast.",
      narrative: "Minh came to Portland from Saigon via Paris. He met Clara at a zoning hearing in 1977 and, by his own account, argued with her for six months before asking her to dinner.",
      parents: [], spouse: "p14", children: ["p19"]
    },
    p17: {
      id: "p17", name: "Julian Lowe", birth: 1972, death: null,
      gen: 5, role: "Documentary filmmaker",
      place: "Brooklyn, New York",
      initials: "JL", color: "#7a5a6a",
      bio: "Director of four feature documentaries; two Peabodys.",
      narrative: "Julian's films are long and quiet. He credits his grandmother's marshes — Iris's paintings — for teaching him how to hold a shot.",
      parents: ["p12", "p15"], spouse: "p20", children: ["p22"]
    },
    p18: {
      id: "p18", name: "Hannah Lowe", birth: 1975, death: null,
      gen: 5, role: "Conservation biologist",
      place: "Nairobi, Kenya",
      initials: "HL", color: "#5a6a3a",
      bio: "Field director, East African Grassland Initiative.",
      narrative: "Hannah keeps a small apartment in Nairobi and a smaller tent everywhere else. She writes her mother a letter — on paper — every Sunday.",
      parents: ["p12", "p15"], spouse: null, children: ["p23"]
    },
    p19: {
      id: "p19", name: "Nora Whitfield-Tran", birth: 1982, death: null,
      gen: 5, role: "Software engineer",
      place: "Oakland, California",
      initials: "NW", color: "#6a7a5a",
      bio: "Builds tools for climate-adaptation planners.",
      narrative: "Nora grew up between a drafting table and a planning office. She writes code the way her mother draws — lightly, with a great deal erased.",
      parents: ["p14", "p16"], spouse: "p21", children: ["p24", "p25"]
    },
    p20: {
      id: "p20", name: "Alex Koenig", birth: 1974, death: null,
      gen: 5, role: "Julian's husband · Sound designer",
      place: "Brooklyn, New York",
      initials: "AK", color: "#5a5a7a",
      bio: "Works in film and long-form audio; collaborator on all of Julian's films.",
      narrative: "Alex records the quiet. He has field recordings of every room in every house the family has ever lived in — an archive he began as a wedding present.",
      parents: [], spouse: "p17", children: ["p22"]
    },
    p21: {
      id: "p21", name: "Sofia Reyes", birth: 1984, death: null,
      gen: 5, role: "Nora's wife · Epidemiologist",
      place: "Oakland, California",
      initials: "SR", color: "#8a5a5a",
      bio: "Public-health researcher at UC Berkeley.",
      narrative: "Sofia was the first of her family to leave the Central Valley. She and Nora were married under a live oak in 2014.",
      parents: [], spouse: "p19", children: ["p24", "p25"]
    },
    p22: {
      id: "p22", name: "Wren Lowe-Koenig", birth: 2011, death: null,
      gen: 6, role: "Student",
      place: "Brooklyn, New York",
      initials: "WL", color: "#7a6a4a",
      bio: "Age 14. Plays cello (badly, she insists).",
      narrative: "Wren was named for her great-grandmother's favorite marsh bird. She is writing, slowly, a graphic novel about Elias crossing the Atlantic.",
      parents: ["p17", "p20"], spouse: null, children: []
    },
    p23: {
      id: "p23", name: "Theo Lowe", birth: 2014, death: null,
      gen: 6, role: "Student",
      place: "Nairobi, Kenya",
      initials: "TL", color: "#6a8a5a",
      bio: "Age 11. Wants to be a paleontologist.",
      narrative: "Theo visits the Ashworth house in Salem every summer. He has inherited, apparently, the family habit of arguing affectionately.",
      parents: ["p18", null], spouse: null, children: []
    },
    p24: {
      id: "p24", name: "Lila Whitfield-Reyes", birth: 2016, death: null,
      gen: 6, role: "Student",
      place: "Oakland, California",
      initials: "LR", color: "#9a7a6a",
      bio: "Age 9. Keeps a jar of leaves from every park she visits.",
      narrative: "Lila is — her mothers agree — entirely Margaret Holloway in miniature. She has already learned the Latin names for six kinds of oak.",
      parents: ["p19", "p21"], spouse: null, children: []
    },
    p25: {
      id: "p25", name: "Mateo Whitfield-Reyes", birth: 2019, death: null,
      gen: 6, role: "Child",
      place: "Oakland, California",
      initials: "MR", color: "#5a6a7a",
      bio: "Age 6. Calls every dog 'sir.'",
      narrative: "Mateo is the youngest of the Ashworths, for now.",
      parents: ["p19", "p21"], spouse: null, children: []
    }
  }
};
