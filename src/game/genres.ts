/**
 * Genres are defined by seed artists rather than Apple's genre index. A raw
 * genre search returns a lot of catalogue filler; a party game needs songs
 * people can name in three seconds, so the seeds are deliberately curated.
 */
interface GenreBase {
  id: string
  label: string
  emoji: string
}

/** Most genres are defined by their acts: pull each artist's best-known songs. */
interface ArtistGenre extends GenreBase {
  kind: 'artist'
  seeds: string[]
}

/**
 * Some categories can't be seeded by artist. A film composer's catalogue is
 * mostly unnamed score cues, so "Film & TV Themes" names the actual pieces.
 */
interface TrackGenre extends GenreBase {
  kind: 'track'
  tracks: string[]
}

export type Genre = ArtistGenre | TrackGenre

export const GENRES: Genre[] = [
  {
    id: 'britpop',
    label: 'Britpop',
    emoji: '🇬🇧',
    kind: 'artist',
    seeds: ['Oasis', 'Blur', 'Pulp', 'Suede', 'The Verve', 'Supergrass', 'Elastica', 'Ocean Colour Scene', 'Sleeper', 'Shed Seven', 'Ash', 'Travis', 'Manic Street Preachers', 'The Bluetones'],
  },
  {
    id: 'eighties',
    label: '80s Pop',
    emoji: '📼',
    kind: 'artist',
    seeds: ['a-ha', 'Wham!', 'Madonna', 'Duran Duran', 'Tears for Fears', 'Cyndi Lauper', 'Eurythmics', 'Culture Club', 'Depeche Mode', 'Hall & Oates', 'Bonnie Tyler', 'Rick Astley', 'Kim Wilde', 'Soft Cell', 'Toto', 'Phil Collins'],
  },
  {
    id: 'rnb',
    label: '90s R&B',
    emoji: '💿',
    kind: 'artist',
    seeds: ['TLC', "Destiny's Child", 'Boyz II Men', 'Aaliyah', 'Brandy', 'Mary J. Blige', 'En Vogue', 'SWV', 'Blackstreet', 'Montell Jordan', 'Usher', 'Mariah Carey', 'Janet Jackson', 'Salt-N-Pepa'],
  },
  {
    id: 'hiphop',
    label: 'Hip Hop',
    emoji: '🎤',
    kind: 'artist',
    seeds: ['The Notorious B.I.G.', '2Pac', 'Nas', 'JAY-Z', 'Wu-Tang Clan', 'Dr. Dre', 'Snoop Dogg', 'Missy Elliott', 'OutKast', 'Eminem', 'Kanye West', 'Public Enemy', 'Run-DMC', 'A Tribe Called Quest', 'Beastie Boys'],
  },
  {
    id: 'indie',
    label: 'Landfill Indie',
    emoji: '🎸',
    kind: 'artist',
    seeds: ['Arctic Monkeys', 'The Killers', 'Franz Ferdinand', 'Kaiser Chiefs', 'Bloc Party', 'The Libertines', 'Razorlight', 'Editors', 'Maximo Park', 'The Fratellis', 'Hard-Fi', 'The Kooks', 'The Pigeon Detectives', 'Kasabian'],
  },
  {
    id: 'disco',
    label: 'Disco',
    emoji: '🪩',
    kind: 'artist',
    seeds: ['CHIC', 'Donna Summer', 'Bee Gees', 'Sister Sledge', 'Earth, Wind & Fire', 'KC and the Sunshine Band', 'Gloria Gaynor', 'ABBA', 'Village People', 'Diana Ross', 'The Trammps', 'Kool & The Gang'],
  },
  {
    id: 'anthems',
    label: 'Rock Anthems',
    emoji: '🤘',
    kind: 'artist',
    seeds: ['Queen', 'AC/DC', "Guns N' Roses", 'Bon Jovi', 'Led Zeppelin', 'Def Leppard', 'Aerosmith', 'Journey', 'Van Halen', 'The Who', 'Fleetwood Mac', 'Thin Lizzy'],
  },
  {
    id: 'grunge',
    label: 'Grunge',
    emoji: '🩶',
    kind: 'artist',
    seeds: ['Nirvana', 'Pearl Jam', 'Soundgarden', 'Alice In Chains', 'Stone Temple Pilots', 'The Smashing Pumpkins', 'Hole', 'Mudhoney', 'Bush', 'Temple of the Dog'],
  },
  {
    id: 'motown',
    label: 'Motown & Soul',
    emoji: '✨',
    kind: 'artist',
    seeds: ['The Supremes', 'Marvin Gaye', 'Stevie Wonder', 'The Temptations', 'Aretha Franklin', 'Otis Redding', 'Four Tops', 'Smokey Robinson & The Miracles', 'The Jackson 5', 'Al Green', 'Wilson Pickett'],
  },
  {
    id: 'bangers',
    label: 'Pop Bangers',
    emoji: '💅',
    kind: 'artist',
    seeds: ['Lady Gaga', 'Katy Perry', 'Rihanna', 'Taylor Swift', 'Beyoncé', 'Dua Lipa', 'Ariana Grande', 'Justin Timberlake', 'Britney Spears', 'Kesha', 'Charli xcx', 'Robyn'],
  },
  {
    id: 'emo',
    label: 'Emo & Pop Punk',
    emoji: '🖤',
    kind: 'artist',
    seeds: ['My Chemical Romance', 'Fall Out Boy', 'blink-182', 'Green Day', 'Paramore', 'Panic! At The Disco', 'Sum 41', 'Good Charlotte', 'Jimmy Eat World', 'Taking Back Sunday', 'The Offspring'],
  },
  {
    id: 'dancefloor',
    label: 'Dance Floor',
    emoji: '🔊',
    kind: 'artist',
    seeds: ['Daft Punk', 'Fatboy Slim', 'The Prodigy', 'The Chemical Brothers', 'Basement Jaxx', 'Groove Armada', 'Underworld', 'Moby', 'Faithless', 'Calvin Harris', 'Stardust'],
  },
  {
    id: 'reggae',
    label: 'Reggae & Ska',
    emoji: '🇯🇲',
    kind: 'artist',
    seeds: ['Bob Marley & The Wailers', 'Toots & The Maytals', 'The Specials', 'Madness', 'UB40', 'Desmond Dekker', 'Jimmy Cliff', 'The Selecter', 'Gregory Isaacs', 'Dennis Brown'],
  },
  {
    id: 'country',
    label: 'Country',
    emoji: '🤠',
    kind: 'artist',
    seeds: ['Dolly Parton', 'Johnny Cash', 'Shania Twain', 'Garth Brooks', 'Willie Nelson', 'Kenny Rogers', 'Tammy Wynette', 'Chris Stapleton', 'Kacey Musgraves', 'Patsy Cline'],
  },
  {
    id: 'themes',
    label: 'Film & TV Themes',
    emoji: '🎬',
    kind: 'track',
    tracks: [
      'Star Wars Main Title John Williams', 'Jaws Theme John Williams',
      'Raiders March Indiana Jones John Williams', 'Jurassic Park Theme John Williams',
      "Hedwig's Theme Harry Potter John Williams", 'Superman March John Williams',
      'The Pink Panther Theme Henry Mancini', 'Mission Impossible Theme Lalo Schifrin',
      'James Bond Theme John Barry', 'Gonna Fly Now Rocky Bill Conti',
      'Chariots of Fire Vangelis', 'Ghostbusters Ray Parker Jr',
      'Back to the Future Theme Alan Silvestri', 'The Good the Bad and the Ugly Ennio Morricone',
      "He's a Pirate Pirates of the Caribbean", 'Game of Thrones Main Title Ramin Djawadi',
      'The Simpsons Theme Danny Elfman', 'Doctor Who Theme',
      'Halloween Theme John Carpenter', 'The Godfather Waltz Nino Rota',
      'Axel F Beverly Hills Cop Harold Faltermeyer', 'Top Gun Anthem Harold Faltermeyer',
      'Lux Aeterna Requiem for a Dream Clint Mansell', 'Cornfield Chase Interstellar Hans Zimmer',
      'Terminator Theme Brad Fiedel', 'Stranger Things Theme Kyle Dixon',
    ],
  },
  {
    id: 'christmas',
    label: 'Christmas',
    emoji: '🎄',
    kind: 'track',
    tracks: [
      'All I Want for Christmas Is You Mariah Carey', 'Last Christmas Wham!',
      'Merry Xmas Everybody Slade', 'Fairytale of New York The Pogues',
      'I Wish It Could Be Christmas Everyday Wizzard', 'Rockin Around the Christmas Tree Brenda Lee',
      'Jingle Bell Rock Bobby Helms', "Do They Know It's Christmas Band Aid",
      'Merry Christmas Everyone Shakin Stevens', 'Driving Home for Christmas Chris Rea',
      'White Christmas Bing Crosby', 'Stop the Cavalry Jona Lewie',
      'Step Into Christmas Elton John', 'Wonderful Christmastime Paul McCartney',
      'Happy Xmas War Is Over John Lennon', 'Santa Baby Eartha Kitt',
      '"It\'s Beginning to Look a Lot Like Christmas" Michael Buble', 'Let It Snow Dean Martin',
      'Sleigh Ride The Ronettes', 'Mistletoe and Wine Cliff Richard',
      '2000 Miles The Pretenders', 'Lonely This Christmas Mud',
      'Christmas Wrapping The Waitresses', 'Underneath the Tree Kelly Clarkson',
    ],
  },
]

export const GENRE_BY_ID = new Map(GENRES.map((g) => [g.id, g]))

export const toOption = (g: Genre) => ({ id: g.id, label: g.label, emoji: g.emoji })
