/**
 * Genres are seeded by act rather than by Spotify's genre tags. A raw genre
 * search returns a lot of catalogue filler; a party game needs songs people can
 * name in three seconds, so the seeds are curated and each act's *top* tracks
 * are what actually get queued.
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
 * mostly unnamed score cues, so these name the actual pieces instead.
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
  {
    id: 'bolly-golden',
    label: 'Bollywood Classics',
    emoji: '📽️',
    kind: 'artist',
    seeds: ['Kishore Kumar', 'Mohammed Rafi', 'Lata Mangeshkar', 'Asha Bhosle', 'R. D. Burman', 'Mukesh', 'Kalyanji-Anandji', 'Laxmikant-Pyarelal', 'S. D. Burman', 'Manna Dey', 'Hemant Kumar', 'Shankar-Jaikishan'],
  },
  {
    id: 'bolly-90s',
    label: 'Bollywood 90s & 00s',
    emoji: '💃',
    kind: 'artist',
    seeds: ['Kumar Sanu', 'Alka Yagnik', 'Udit Narayan', 'Sonu Nigam', 'Shreya Ghoshal', 'A.R. Rahman', 'Nadeem-Shravan', 'Jatin-Lalit', 'Anu Malik', 'Sunidhi Chauhan', 'KK', 'Himesh Reshammiya', 'Shaan', 'Abhijeet'],
  },
  {
    id: 'bolly-now',
    label: 'Bollywood Now',
    emoji: '🎬',
    kind: 'artist',
    seeds: ['Arijit Singh', 'Pritam', 'Neha Kakkar', 'Badshah', 'Vishal-Shekhar', 'Amit Trivedi', 'Shreya Ghoshal', 'Jubin Nautiyal', 'Darshan Raval', 'Armaan Malik', 'Tanishk Bagchi', 'Sachet-Parampara'],
  },
  {
    id: 'kollywood',
    label: 'Kollywood',
    emoji: '🌴',
    kind: 'artist',
    seeds: ['Ilaiyaraaja', 'A.R. Rahman', 'Anirudh Ravichander', 'Yuvan Shankar Raja', 'Harris Jayaraj', 'S. P. Balasubrahmanyam', 'Santhosh Narayanan', 'D. Imman', 'G. V. Prakash Kumar', 'Sid Sriram', 'Devi Sri Prasad', 'Vidyasagar'],
  },
  {
    id: 'tollywood',
    label: 'Tollywood',
    emoji: '🪔',
    kind: 'artist',
    seeds: ['Devi Sri Prasad', 'S. S. Thaman', 'M. M. Keeravani', 'Anirudh Ravichander', 'Mickey J. Meyer', 'Sid Sriram', 'Koti', 'Mani Sharma', 'Chakri', 'Armaan Malik', 'Anurag Kulkarni'],
  },
  {
    id: 'mollywood',
    label: 'Mollywood',
    emoji: '🥥',
    kind: 'artist',
    seeds: ['Gopi Sundar', 'Vidyasagar', 'M. Jayachandran', 'Sushin Shyam', 'Deepak Dev', 'Bijibal', 'K. S. Chithra', 'Sithara Krishnakumar', 'Vineeth Sreenivasan', 'Shreya Ghoshal'],
  },
  {
    id: 'punjabi',
    label: 'Punjabi & Bhangra',
    emoji: '🪘',
    kind: 'artist',
    seeds: ['Diljit Dosanjh', 'Sidhu Moose Wala', 'AP Dhillon', 'Karan Aujla', 'Gurdas Maan', 'Guru Randhawa', 'Honey Singh', 'Amrinder Gill', 'Jazzy B', 'Shubh', 'Ammy Virk', 'Panjabi MC'],
  },
  {
    id: 'kpop',
    label: 'K-Pop',
    emoji: '🇰🇷',
    kind: 'artist',
    seeds: ['BTS', 'BLACKPINK', 'TWICE', 'EXO', 'Red Velvet', 'SEVENTEEN', 'Girls\' Generation', 'BIGBANG', 'NewJeans', 'Stray Kids', 'IU', 'PSY', 'aespa', '(G)I-DLE'],
  },
  {
    id: 'latin',
    label: 'Latin & Reggaeton',
    emoji: '🌶️',
    kind: 'artist',
    seeds: ['Bad Bunny', 'Shakira', 'Daddy Yankee', 'J Balvin', 'Luis Fonsi', 'Karol G', 'Ricky Martin', 'Enrique Iglesias', 'Maluma', 'Ozuna', 'Rosalía', 'Marc Anthony'],
  },
  {
    id: 'afrobeats',
    label: 'Afrobeats',
    emoji: '🌍',
    kind: 'artist',
    seeds: ['Burna Boy', 'Wizkid', 'Davido', 'Tems', 'Rema', 'Ayra Starr', 'Fireboy DML', 'Asake', 'Yemi Alade', 'Mr Eazi', 'CKay', 'Omah Lay'],
  },
  {
    id: 'sixties',
    label: 'The 60s',
    emoji: '☮️',
    kind: 'artist',
    seeds: ['The Beatles', 'The Rolling Stones', 'The Beach Boys', 'The Kinks', 'Bob Dylan', 'The Who', 'Jimi Hendrix', 'Simon & Garfunkel', 'The Doors', 'Creedence Clearwater Revival', 'The Monkees', 'Dusty Springfield'],
  },
  {
    id: 'seventies',
    label: 'The 70s',
    emoji: '🕺',
    kind: 'artist',
    seeds: ['ABBA', 'Fleetwood Mac', 'David Bowie', 'Elton John', 'Queen', 'Stevie Wonder', 'Bee Gees', 'Pink Floyd', 'Led Zeppelin', 'The Eagles', 'Blondie', 'Donna Summer'],
  },
  {
    id: 'nineties',
    label: 'The 90s',
    emoji: '📟',
    kind: 'artist',
    seeds: ['Spice Girls', 'Backstreet Boys', 'Britney Spears', 'TLC', 'Nirvana', 'Oasis', 'Radiohead', 'Whitney Houston', 'Mariah Carey', 'Take That', 'R.E.M.', 'No Doubt'],
  },
  {
    id: 'noughties',
    label: 'The 00s',
    emoji: '💽',
    kind: 'artist',
    seeds: ['Beyoncé', 'Coldplay', 'Eminem', 'OutKast', 'Rihanna', 'The Killers', 'Amy Winehouse', 'Kanye West', 'Gwen Stefani', 'Linkin Park', 'Nelly', 'Black Eyed Peas'],
  },
  {
    id: 'tens',
    label: 'The 2010s',
    emoji: '🤳',
    kind: 'artist',
    seeds: ['Adele', 'Ed Sheeran', 'Taylor Swift', 'Drake', 'Bruno Mars', 'Lorde', 'The Weeknd', 'Sia', 'Calvin Harris', 'Ariana Grande', 'Post Malone', 'Billie Eilish'],
  },
]

export const GENRE_BY_ID = new Map(GENRES.map((g) => [g.id, g]))

export const toOption = (g: Genre) => ({ id: g.id, label: g.label, emoji: g.emoji })
