const express = require('express');
const cors = require('cors');
const axios = require('axios');
const cheerio = require('cheerio');

const app = express();
const PORT = process.env.PORT || 8080;
app.use(cors());

// Parse JSON bodies
app.use(express.json());



async function getInstagramFollowers(profileUrlOrUserId) {
    try {
        const username = profileUrlOrUserId.split('/').filter(Boolean).pop() || profileUrlOrUserId;
        const url = profileUrlOrUserId.startsWith('http') ? profileUrlOrUserId : `https://www.instagram.com/${profileUrlOrUserId}/`;

        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5',
            'Accept-Encoding': 'gzip, deflate, br',
            'DNT': '1',
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'none'
        };

        const response = await axios.get(url, {
            headers,
            timeout: 10000,
            maxRedirects: 5
        });

        const $ = cheerio.load(response.data);

        // Initialize the instaDetails object with default values
        let instaDetails = {
            followersCount: 0,
            followingCount: 0,
            postsCount: 0
        };

        // Method 1: Try to extract from window._sharedData
        $('script').each((i, script) => {
            const content = $(script).html();
            if (content && content.includes('window._sharedData')) {
                try {
                    const match = content.match(/window\._sharedData\s*=\s*({.+?});/);
                    if (match) {
                        const data = JSON.parse(match[1]);
                        const userInfo = data?.entry_data?.ProfilePage?.[0]?.graphql?.user;

                        if (userInfo) {
                            if (userInfo.edge_followed_by?.count) {
                                instaDetails.followersCount = userInfo.edge_followed_by.count;
                            }
                            if (userInfo.edge_follow?.count) {
                                instaDetails.followingCount = userInfo.edge_follow.count;
                            }
                            if (userInfo.edge_owner_to_timeline_media?.count) {
                                instaDetails.postsCount = userInfo.edge_owner_to_timeline_media.count;
                            }
                        }
                    }
                } catch (e) { }
            }
        });

        // Method 2: Try to extract from JSON-LD structured data
        if (instaDetails.followersCount === 0) {
            $('script[type="application/ld+json"]').each((i, script) => {
                try {
                    const jsonData = JSON.parse($(script).html());
                    if (jsonData.mainEntityOfPage?.interactionStatistic) {
                        const stats = jsonData.mainEntityOfPage.interactionStatistic;

                        const followStat = stats.find(stat =>
                            stat.interactionType === 'http://schema.org/FollowAction'
                        );
                        if (followStat?.userInteractionCount) {
                            instaDetails.followersCount = parseInt(followStat.userInteractionCount);
                        }
                    }
                } catch (e) { }
            });
        }

        // Method 3: Try to extract from meta description
        if (instaDetails.followersCount === 0) {
            const metaContent = $('meta[property="og:description"]').attr('content');
            if (metaContent) {
                // Extract followers
                const followersMatch = metaContent.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*Followers/i);
                if (followersMatch) {
                    instaDetails.followersCount = parseCountString(followersMatch[1]);
                }

                // Extract following
                const followingMatch = metaContent.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*Following/i);
                if (followingMatch) {
                    instaDetails.followingCount = parseCountString(followingMatch[1]);
                }

                // Extract posts
                const postsMatch = metaContent.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*Posts/i);
                if (postsMatch) {
                    instaDetails.postsCount = parseCountString(postsMatch[1]);
                }
            }
        }

        // Method 4: Try to extract from any script containing edge data
        if (instaDetails.followersCount === 0) {
            $('script').each((i, script) => {
                const content = $(script).html();
                if (content && (content.includes('edge_followed_by') || content.includes('edge_follow') || content.includes('edge_owner_to_timeline_media'))) {
                    try {
                        // Look for JSON objects containing edge data
                        const jsonMatches = content.match(/{[^{}]*"edge_(?:followed_by|follow|owner_to_timeline_media)"[^{}]*}/g);
                        if (jsonMatches) {
                            for (const match of jsonMatches) {
                                try {
                                    const data = JSON.parse(match);

                                    if (data.edge_followed_by?.count && instaDetails.followersCount === 0) {
                                        instaDetails.followersCount = data.edge_followed_by.count;
                                    }
                                    if (data.edge_follow?.count && instaDetails.followingCount === 0) {
                                        instaDetails.followingCount = data.edge_follow.count;
                                    }
                                    if (data.edge_owner_to_timeline_media?.count && instaDetails.postsCount === 0) {
                                        instaDetails.postsCount = data.edge_owner_to_timeline_media.count;
                                    }
                                } catch (e) { }
                            }
                        }
                    } catch (e) { }
                }
            });
        }

        // Method 5: Try to extract from page text (fallback method)
        if (instaDetails.followersCount === 0 || instaDetails.followingCount === 0 || instaDetails.postsCount === 0) {
            const pageText = $('body').text();

            if (instaDetails.followersCount === 0) {
                const followersMatch = pageText.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*followers/i);
                if (followersMatch) {
                    instaDetails.followersCount = parseCountString(followersMatch[1]);
                    instaDetails.memberType =  getMemberType(parseCountString(followersMatch[1]));
                }
            }

            if (instaDetails.followingCount === 0) {
                const followingMatch = pageText.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*following/i);
                if (followingMatch) {
                    instaDetails.followingCount = parseCountString(followingMatch[1]);
                }
            }

            if (instaDetails.postsCount === 0) {
                const postsMatch = pageText.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*posts/i);
                if (postsMatch) {
                    instaDetails.postsCount = parseCountString(postsMatch[1]);
                }
            }
        }

        console.log({
            followersCount: instaDetails.followersCount,
            followingCount: instaDetails.followingCount,
            postsCount: instaDetails.postsCount,
        })

        return {
            followersCount: instaDetails.followersCount,
            followingCount: instaDetails.followingCount,
            postsCount: instaDetails.postsCount,
        }

    } catch (error) {

        console.error('Error fetching Instagram data:', error);

        return {
            followersCount: 0,
            followingCount: 0,
            postsCount: 0,
            memberType : "Starter Member"
        }
    }
}

function parseCountString(str) {
    const cleanStr = str.replace(/,/g, '');
    const multipliers = { K: 1000, M: 1000000, B: 1000000000 };

    const match = cleanStr.match(/^(\d+(?:\.\d+)?)([KMB]?)$/i);
    if (match) {
        const num = parseFloat(match[1]);
        const multiplier = multipliers[match[2]?.toUpperCase()] || 1;
        return Math.round(num * multiplier);
    }
    return parseInt(cleanStr) || 0;
}


app.get('/insta/:id', async (req, res) => {

    const instaId = req.params.id;
    const data = await getInstagramFollowers(instaId);
    res.send(data);
});

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    message: 'Express server is running!',
    endpoints: [
      'GET /',
      'GET /api/data'
    ]
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Start the server
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
