const puppeteer = require('puppeteer');
const InstagramAuth = require('./instagram-auth');
const path = require('path');

/**
 * Instagram Posts Scraper with Authentication Support
 * 
 * Features:
 * - Scrape Instagram posts from any public profile
 * - Optional authentication using session ID or credentials
 * - Handles both authenticated and guest scraping
 * - Multiple scraping approaches for better success rate
 * 
 * Usage:
 * 1. Set username and maxPosts in the main execution section
 * 2. Choose authentication method:
 *    - Session ID: Set instagramSessionId (recommended)
 *    - Credentials: Set instagramUsername and instagramPassword
 *    - No auth: Leave all auth fields null
 * 3. Run the script: node instagram-posts-final.js
 * 
 * Note: Authentication helps access more content but Instagram may still block detailed scraping
 */

async function scrapeInstagramPosts(username, maxPosts = 10, authOptions = {}) {
    let auth = null;
    let browser = null;
    let page = null;

    try {
        // Initialize authentication if provided
        if (authOptions.sessionId) {
            auth = new InstagramAuth();
            
            console.log('🔐 Using session ID authentication...');
            await auth.login(authOptions.sessionId, { headless: true });
            
            browser = auth.getBrowser();
            page = auth.getPage();
        } else {
            // No authentication - use regular browser
            console.log('⚠️ No authentication provided - scraping as guest');
            browser = await puppeteer.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-accelerated-2d-canvas',
                    '--no-first-run',
                    '--no-zygote',
                    '--disable-gpu',
                    '--disable-web-security',
                    '--disable-features=VizDisplayCompositor'
                ]
            });
            page = await browser.newPage();
            
            // Set user agent to avoid detection
            await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
            await page.setViewport({ width: 1366, height: 768 });
        }
        
        // Block images and other resources to speed up loading
        await page.setRequestInterception(true);
        page.on('request', (req) => {
            if (req.resourceType() === 'image' || req.resourceType() === 'media') {
                req.abort();
            } else {
                req.continue();
            }
        });
        
        console.log(`🔍 Scraping Instagram posts for @${username}...`);
        await page.goto(`https://www.instagram.com/${username}/`, {
            waitUntil: 'networkidle2',
            timeout: 30000
        });

        // Wait for the profile to load
        await new Promise(resolve => setTimeout(resolve, 3000));

        // Check if profile exists
        const pageContent = await page.content();
        if (pageContent.includes("Sorry, this page isn't available")) {
            throw new Error(`❌ Profile @${username} not found`);
        }
        
        if (pageContent.includes("This Account is Private")) {
            throw new Error(`🔒 Profile @${username} is private - cannot scrape posts`);
        }

        console.log(`📱 Loading posts for @${username}...`);

        // Smart incremental scroll logic to collect all posts
        console.log('📜 Starting smart incremental scroll to collect all posts...');
        
        let allPostLinks = new Set(); // Use Set to automatically handle duplicates
        let scrollAttempts = 0;
        const maxScrollAttempts = 100; // Increased for thoroughness
        let noNewLinksCount = 0;
        const maxNoNewLinksAttempts = 3; // Stop if no new links for 3 consecutive attempts

        while (scrollAttempts < maxScrollAttempts && noNewLinksCount < maxNoNewLinksAttempts) {
            // Get current post links
            const currentPostLinks = await page.evaluate(() => {
                const links = [];
                const postElements = document.querySelectorAll('a[href*="/p/"]');
                
                postElements.forEach(element => {
                    const href = element.getAttribute('href');
                    if (href && href.includes('/p/')) {
                        // Convert relative URLs to absolute
                        const fullUrl = href.startsWith('http') ? href : `https://www.instagram.com${href}`;
                        links.push(fullUrl);
                    }
                });
                
                return links;
            });

            console.log(`📊 Found ${currentPostLinks.length} post links on page`);

            // Add new links to our collection
            const previousCount = allPostLinks.size;
            currentPostLinks.forEach(link => allPostLinks.add(link));
            const newLinksCount = allPostLinks.size - previousCount;

            if (newLinksCount > 0) {
                console.log(`✅ Added ${newLinksCount} new unique posts (Total: ${allPostLinks.size})`);
                noNewLinksCount = 0; // Reset counter
            } else {
                noNewLinksCount++;
                console.log(`⏳ No new unique posts found (attempt ${noNewLinksCount}/${maxNoNewLinksAttempts})`);
            }

            // Check if we have enough posts
            if (allPostLinks.size >= maxPosts) {
                console.log(`🎯 Target of ${maxPosts} posts reached! (Found: ${allPostLinks.size})`);
                break;
            }

            // Scroll down to load more content
            await page.evaluate(() => {
                // Multiple scroll strategies for better content loading
                const currentScroll = window.pageYOffset;
                const documentHeight = document.body.scrollHeight;
                const viewportHeight = window.innerHeight;
                
                // Strategy 1: Scroll to bottom
                window.scrollTo(0, documentHeight);
                
                // Strategy 2: Additional scroll by viewport height
                setTimeout(() => {
                    window.scrollBy(0, viewportHeight);
                }, 500);
                
                // Strategy 3: Smooth scroll to trigger lazy loading
                setTimeout(() => {
                    window.scrollTo({
                        top: documentHeight,
                        behavior: 'smooth'
                    });
                }, 1000);
            });

            // Progressive wait time based on attempt number
            const waitTime = Math.min(2000 + (scrollAttempts * 100), 5000);
            await new Promise(resolve => setTimeout(resolve, waitTime));

            scrollAttempts++;
        }

        console.log(`📊 Scroll complete! Total attempts: ${scrollAttempts}, Unique posts collected: ${allPostLinks.size}`);

        // Convert Set to Array for easier handling
        const postUrls = Array.from(allPostLinks);

        console.log(`🎯 Final collection: ${postUrls.length} unique posts found`);

        if (postUrls.length === 0) {
            console.log('⚠️ No posts found. Profile might be empty or private.');
            return [];
        }

        // Limit to maxPosts if specified
        const finalPostUrls = maxPosts ? postUrls.slice(0, maxPosts) : postUrls;
        console.log(`🔍 Processing ${finalPostUrls.length} posts...`);

        const postsData = [];

        // For each post, try to extract what we can from the profile page
        for (let i = 0; i < finalPostUrls.length; i++) {
            const postUrl = finalPostUrls[i];
            console.log(`📱 Processing post ${i + 1}/${finalPostUrls.length}`);

            try {
                // Try to get basic info from the profile page first
                const basicInfo = await page.evaluate((url) => {
                    // Find the post container on the profile page
                    const postLink = document.querySelector(`a[href="${url}"]`);
                    if (!postLink) return null;

                    const container = postLink.closest('article') || postLink.closest('div');
                    if (!container) return null;

                    const data = {};

                    // Try to get thumbnail image
                    const img = container.querySelector('img');
                    if (img) {
                        data.imageUrl = img.src || img.getAttribute('srcset')?.split(' ')[0];
                    }

                    return data;
                }, postUrl);

                // Create post data
                const postData = {
                    postNumber: i + 1,
                    postUrl: postUrl,
                    imageUrl: basicInfo?.imageUrl || 'Not available',
                    caption: 'Not available (Instagram blocks detailed scraping)',
                    likes: 'Not available (Instagram blocks detailed scraping)',
                    comments: 'Not available (Instagram blocks detailed scraping)',
                    postDate: 'Not available (Instagram blocks detailed scraping)',
                    note: 'Instagram has strong anti-bot measures that prevent detailed post scraping'
                };

                postsData.push(postData);
                console.log(`✅ Post ${i + 1}: ${postData.imageUrl !== 'Not available' ? 'Has thumbnail' : 'No thumbnail'}`);

            } catch (error) {
                console.error(`❌ Error processing post ${i + 1}:`, error.message);
                // Add the post with minimal data
                postsData.push({
                    postNumber: i + 1,
                    postUrl: postUrl,
                    imageUrl: 'Error loading',
                    caption: 'Error loading',
                    likes: 'Error loading',
                    comments: 'Error loading',
                    postDate: 'Error loading',
                    note: 'Error occurred during scraping'
                });
            }
        }

        console.log(`✅ Successfully scraped ${postsData.length} posts`);
        return postsData;

    } catch (error) {
        console.error('❌ Error scraping posts:', error);
        throw error;
    } finally {
        if (auth) {
            await auth.close();
        } else if (browser) {
            await browser.close();
        }
    }
}

// Function to format posts data nicely
function formatPostsData(posts, username) {
    return {
        username: `@${username}`,
        totalPosts: posts.length,
        scrapingNote: 'Instagram has strong anti-bot measures. This scraper gets post URLs and basic info, but detailed data (likes, comments, captions) is often blocked.',
        posts: posts.map(post => ({
            'Post #': post.postNumber,
            'Post URL': post.postUrl,
            'Image URL': post.imageUrl,
            'Caption': post.caption,
            'Likes Count': post.likes,
            'Comments Count': post.comments,
            'Post Date': post.postDate,
            'Note': post.note
        }))
    };
}

// Alternative approach: Try to get some data from the profile page itself
async function scrapeProfilePosts(username, maxPosts = 10, authOptions = {}) {
    let auth = null;
    let browser = null;
    let page = null;

    try {
        // Initialize authentication if provided
        if (authOptions.sessionId) {
            auth = new InstagramAuth();
            
            console.log('🔐 Using session ID authentication...');
            await auth.login(authOptions.sessionId, { headless: true });
            
            browser = auth.getBrowser();
            page = auth.getPage();
        } else {
            // No authentication - use regular browser
            console.log('⚠️ No authentication provided - scraping as guest');
            browser = await puppeteer.launch({
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-accelerated-2d-canvas',
                    '--no-first-run',
                    '--no-zygote',
                    '--disable-gpu'
                ]
            });
            page = await browser.newPage();
            
            await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
            await page.setViewport({ width: 1366, height: 768 });
        }
        
        console.log(`🔍 Alternative approach: Scraping profile posts for @${username}...`);
        await page.goto(`https://www.instagram.com/${username}/`, {
            waitUntil: 'networkidle2',
            timeout: 30000
        });

        await new Promise(resolve => setTimeout(resolve, 5000));

        // Try to extract posts data directly from profile page
        const postsData = await page.evaluate((maxPosts) => {
            const posts = [];
            
            try {
                // Find all post containers
                const postContainers = document.querySelectorAll('article, div[role="link"]');
                
                for (let i = 0; i < Math.min(postContainers.length, maxPosts); i++) {
                    const container = postContainers[i];
                    const post = {};

                    // Get post link
                    const linkElement = container.querySelector('a[href*="/p/"]');
                    if (linkElement) {
                        post.postUrl = linkElement.href;
                    }

                    // Get image
                    const imgElement = container.querySelector('img');
                    if (imgElement) {
                        post.imageUrl = imgElement.src || imgElement.getAttribute('srcset')?.split(' ')[0];
                    }

                    // Try to get any visible text that might be caption
                    const textElements = container.querySelectorAll('span, div');
                    let visibleText = '';
                    textElements.forEach(el => {
                        if (el.textContent && el.textContent.trim().length > 10) {
                            visibleText += el.textContent.trim() + ' ';
                        }
                    });
                    post.caption = visibleText.trim().substring(0, 200) || 'Not visible on profile';

                    if (post.postUrl) {
                        posts.push({
                            postNumber: posts.length + 1,
                            postUrl: post.postUrl,
                            imageUrl: post.imageUrl || 'Not available',
                            caption: post.caption,
                            likes: 'Not available on profile page',
                            comments: 'Not available on profile page',
                            postDate: 'Not available on profile page'
                        });
                    }
                }

                return posts;
            } catch (error) {
                console.error('Error extracting posts:', error);
                return [];
            }
        }, maxPosts);

        console.log(`✅ Found ${postsData.length} posts from profile page`);
        return postsData;

    } catch (error) {
        console.error('❌ Error in alternative approach:', error);
        return [];
    } finally {
        if (auth) {
            await auth.close();
        } else if (browser) {
            await browser.close();
        }
    }
}

// Main execution
(async () => {
    try {
        // 🔧 CHANGE THESE PARAMETERS
        const username = 'virat.kohli'; // Replace with any Instagram username
        const maxPosts = 200; // Number of recent posts to scrape
        
        // 🔐 AUTHENTICATION OPTIONS (Choose one method or leave all null for guest access)
        const authOptions = {
            // Method 1: Session ID (Recommended - most reliable)
            sessionId: 'your_session_id_here', // Get this from your browser's Instagram cookies
        };
        
        console.log(`🚀 Starting Instagram posts scraping for @${username}...`);
        console.log(`📊 Will scrape up to ${maxPosts} recent posts`);
        
        if (authOptions.sessionId) {
            console.log(`🔐 Using session ID authentication`);
        }
        else {
            console.log(`⚠️ No authentication provided - scraping as guest (limited access)`);
        }
        
        // Try the main approach first
        let postsData = await scrapeInstagramPosts(username, maxPosts, authOptions);
        
        // If that doesn't work well, try the alternative approach
        // if (postsData.length === 0 || postsData.every(post => post.imageUrl === 'Not available')) {
        //     console.log('\n🔄 Trying alternative approach...');
        //     postsData = await scrapeProfilePosts(username, maxPosts, authOptions);
        // }
        
        const formattedData = formatPostsData(postsData, username);
        
        console.log('\n📊 === INSTAGRAM POSTS DATA ===');
        console.log(JSON.stringify(formattedData, null, 2));
        
        // Save to file
        const fs = require('fs');
        const filename = `instagram-posts-${username}-${new Date().toISOString().split('T')[0]}.json`;
        const folder = 'instagram-posts';
        const filepath = path.join(folder, filename);
        fs.writeFileSync(filepath, JSON.stringify(formattedData, null, 2));
        console.log(`\n💾 Posts data saved to: ${filename}`);
        
    } catch (error) {
        console.error('💥 Posts scraping failed:', error.message);
    }
})();

module.exports = { scrapeInstagramPosts, scrapeProfilePosts, formatPostsData, InstagramAuth };
