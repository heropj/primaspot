const puppeteer = require('puppeteer');
const InstagramAuth = require('./instagram-auth');
const path = require('path');


/**
 * Instagram Posts Scraper V2 - Enhanced with Proper DOM Extraction
 * 
 * Features:
 * - Extract post_link, post_thumb, post_desc, post_likes, post_comments
 * - Smart incremental scroll to collect all posts
 * - Hover simulation to get likes/comments data
 * - Proper DOM structure analysis
 * 
 * Usage:
 * 1. Set username and maxPosts in the main execution section
 * 2. Set sessionId for authentication
 * 3. Run: node instagram-posts-final-v2.js
 */

async function scrapeInstagramPostsV2(username, maxPosts = 10, authOptions = {}) {
    let auth = null;
    let browser = null;
    let page = null;

    try {
        // Initialize authentication if provided
        if (authOptions.sessionId) {
            auth = new InstagramAuth();
            
            console.log('🔐 Using session ID authentication...');
            await auth.login(authOptions.sessionId, { headless: false }); // Set to false to see hover effects
            
            browser = auth.getBrowser();
            page = auth.getPage();
        } else {
            // No authentication - use regular browser
            console.log('⚠️ No authentication provided - scraping as guest');
            browser = await puppeteer.launch({
                headless: false, // Set to false to see hover effects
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
        
        console.log(`🔍 Scraping Instagram posts for @${username}...`);
        await page.goto(`https://www.instagram.com/${username}/`, {
            waitUntil: 'networkidle2',
            timeout: 30000
        });

        // Wait for the profile to load
        await new Promise(resolve => setTimeout(resolve, 5000));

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
        
        let allPostLinks = new Set();
        let scrollAttempts = 0;
        const maxScrollAttempts = 100;
        let noNewLinksCount = 0;
        const maxNoNewLinksAttempts = 3;

        while (scrollAttempts < maxScrollAttempts && noNewLinksCount < maxNoNewLinksAttempts) {
            // Get current post links
            const currentPostLinks = await page.evaluate(() => {
                const links = [];
                const postElements = document.querySelectorAll('a[href*="/p/"]');
                
                postElements.forEach(element => {
                    const href = element.getAttribute('href');
                    if (href && href.includes('/p/')) {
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
                noNewLinksCount = 0;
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
                const documentHeight = document.body.scrollHeight;
                const viewportHeight = window.innerHeight;
                
                window.scrollTo(0, documentHeight);
                
                setTimeout(() => {
                    window.scrollBy(0, viewportHeight);
                }, 500);
                
                setTimeout(() => {
                    window.scrollTo({
                        top: documentHeight,
                        behavior: 'smooth'
                    });
                }, 1000);
            });

            const waitTime = Math.min(2000 + (scrollAttempts * 100), 5000);
            await new Promise(resolve => setTimeout(resolve, waitTime));

            scrollAttempts++;
        }

        console.log(`📊 Scroll complete! Total attempts: ${scrollAttempts}, Unique posts collected: ${allPostLinks.size}`);

                //should we go to top again?
                await page.evaluate(() => {
                    window.scrollTo(0, 0);
                });

        // Convert Set to Array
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

        // Extract detailed data from each post
        for (let i = 0; i < finalPostUrls.length; i++) {
            const postUrl = finalPostUrls[i];
            console.log(`📱 Processing post ${i + 1}/${finalPostUrls.length}: ${postUrl}`);

            try {
                // Extract post data using the DOM structure you provided
                const postData = await page.evaluate((url) => {
                    const data = {
                        post_link: url,
                        post_thumb: null,
                        post_desc: null,
                        post_likes: null,
                        post_comments: null
                    };

                    try {
                        // Find the post container using the href
                        const postLink = document.querySelector(`a[href*="${url.split('/p/')[1]}"]`);
                        if (!postLink) {
                            console.log('Post link not found on page');
                            return data;
                        }

                        const container = postLink.closest('div');
                        if (!container) {
                            console.log('Post container not found');
                            return data;
                        }

                        // Extract post thumbnail
                        const img = container.querySelector('img');
                        if (img) {
                            data.post_thumb = img.src || img.getAttribute('srcset')?.split(' ')[0];
                        }

                        // Extract post description from img alt attribute
                        if (img && img.alt) {
                            data.post_desc = img.alt;
                        }

                        // Try to find likes and comments (they might be in hover elements)
                        const likesElement = container.querySelector('[aria-label*="like"], [aria-label*="Like"], span:contains("likes"), span:contains("Likes")');
                        if (likesElement) {
                            data.post_likes = likesElement.textContent || likesElement.getAttribute('aria-label');
                        }

                        const commentsElement = container.querySelector('[aria-label*="comment"], [aria-label*="Comment"], span:contains("comments"), span:contains("Comments")');
                        if (commentsElement) {
                            data.post_comments = commentsElement.textContent || commentsElement.getAttribute('aria-label');
                        }

                        // Alternative: Look for any text that might contain numbers (likes/comments)
                        const allText = container.textContent;
                        const likesMatch = allText.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*(?:likes?|like)/i);
                        const commentsMatch = allText.match(/(\d+(?:,\d+)*(?:\.\d+)?[KMB]?)\s*(?:comments?|comment)/i);

                        if (likesMatch && !data.post_likes) {
                            data.post_likes = likesMatch[1];
                        }
                        if (commentsMatch && !data.post_comments) {
                            data.post_comments = commentsMatch[1];
                        }

                        return data;
                    } catch (error) {
                        console.error('Error extracting post data:', error);
                        return data;
                    }
                }, postUrl);

                // If we didn't get likes/comments, try hovering over the post
                if (!postData.post_likes || !postData.post_comments) {
                    console.log(`🔄 Trying hover simulation for post ${i + 1}...`);
                    
                    try {
                        // Find the post element and hover over it
                        const postElement = await page.$(`a[href*="${postUrl.split('/p/')[1]}"]`);
                        if (postElement) {
                            await postElement.hover();
                            await new Promise(resolve => setTimeout(resolve, 3000)); // Wait for hover data to load
                            
                            // Try to extract hover data using the specific DOM structure you provided
                            const hoverData = await page.evaluate((url) => {
                                const data = {};
                                
                                try {
                                    // Look for the hover container with dark background
                                    const hoverContainer = document.querySelector('div[style*="background: rgba(0, 0, 0, 0.7)"]');
                                    if (hoverContainer) {
                                        // Find the ul with likes and comments
                                        const ul = hoverContainer.querySelector('ul');
                                        if (ul) {
                                            const liElements = ul.querySelectorAll('li');
                                            
                                            // First li contains likes
                                            if (liElements[0]) {
                                                const likesSpan = liElements[0].querySelector('span');
                                                if (likesSpan) {
                                                    data.post_likes = likesSpan.textContent.trim();
                                                }
                                            }
                                            
                                            // Second li contains comments
                                            if (liElements[1]) {
                                                const commentsSpan = liElements[1].querySelector('span');
                                                if (commentsSpan) {
                                                    data.post_comments = commentsSpan.textContent.trim();
                                                }
                                            }
                                        }
                                    }
                                    
                                    // Fallback: Look for any elements with numbers that look like likes/comments
                                    if (!data.post_likes || !data.post_comments) {
                                        const allSpans = document.querySelectorAll('span');
                                        const numbers = [];
                                        
                                        allSpans.forEach(span => {
                                            const text = span.textContent.trim();
                                            if (text.match(/^\d+(?:\.\d+)?[KMB]?$/)) {
                                                numbers.push(text);
                                            }
                                        });
                                        
                                        if (numbers.length >= 2) {
                                            data.post_likes = numbers[0];
                                            data.post_comments = numbers[1];
                                        }
                                    }
                                    
                                    return data;
                                } catch (error) {
                                    console.error('Error in hover data extraction:', error);
                                    return data;
                                }
                            }, postUrl);
                            
                            if (hoverData.post_likes) postData.post_likes = hoverData.post_likes;
                            if (hoverData.post_comments) postData.post_comments = hoverData.post_comments;
                            
                            console.log(`🎯 Hover data: Likes=${hoverData.post_likes}, Comments=${hoverData.post_comments}`);
                        }
                    } catch (hoverError) {
                        console.log(`⚠️ Hover simulation failed for post ${i + 1}:`, hoverError.message);
                    }
                }

                // Create final post data
                const finalPostData = {
                    postNumber: i + 1,
                    post_link: postData.post_link,
                    post_thumb: postData.post_thumb || 'Not available',
                    post_desc: postData.post_desc || 'Not available',
                    post_likes: postData.post_likes || 'Not available',
                    post_comments: postData.post_comments || 'Not available'
                };

                postsData.push(finalPostData);
                console.log(`✅ Post ${i + 1}: ${finalPostData.post_thumb !== 'Not available' ? 'Has thumbnail' : 'No thumbnail'} | ${finalPostData.post_likes} | ${finalPostData.post_comments}`);

            } catch (error) {
                console.error(`❌ Error processing post ${i + 1}:`, error.message);
                postsData.push({
                    postNumber: i + 1,
                    post_link: postUrl,
                    post_thumb: 'Error loading',
                    post_desc: 'Error loading',
                    post_likes: 'Error loading',
                    post_comments: 'Error loading'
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
function formatPostsDataV2(posts, username) {
    return {
        username: `@${username}`,
        totalPosts: posts.length,
        scrapingNote: 'Enhanced scraper with proper DOM extraction for post_link, post_thumb, post_desc, post_likes, post_comments',
        posts: posts.map(post => ({
            'Post #': post.postNumber,
            'Post Link': post.post_link,
            'Post Thumbnail': post.post_thumb,
            'Post Description': post.post_desc,
            'Post Likes': post.post_likes,
            'Post Comments': post.post_comments
        }))
    };
}

// Main execution
(async () => {
    try {
        // 🔧 CHANGE THESE PARAMETERS
        const username = 'sportsgully'; // Replace with any Instagram username
        const maxPosts = 20; // Number of recent posts to scrape
        
        // 🔐 AUTHENTICATION OPTIONS
        const authOptions = {
            sessionId: 'your_session_id_here'
        };
        
        console.log(`🚀 Starting Instagram posts scraping V2 for @${username}...`);
        console.log(`📊 Will scrape up to ${maxPosts} recent posts`);
        console.log(`🔐 Using session ID authentication`);
        
        const postsData = await scrapeInstagramPostsV2(username, maxPosts, authOptions);
        const formattedData = formatPostsDataV2(postsData, username);
        
        console.log('\n📊 === INSTAGRAM POSTS DATA V2 ===');
        console.log(JSON.stringify(formattedData, null, 2));
        
        // Save to file
        const fs = require('fs');
        const filename = `instagram-posts-v2-${username}-${new Date().toISOString().split('T')[0]}.json`;
        const folder = 'instagram-posts';
        const filepath = path.join(folder, filename);
        fs.writeFileSync(filepath, JSON.stringify(formattedData, null, 2));
        console.log(`\n💾 Posts data saved to: ${filename}`);
        
    } catch (error) {
        console.error('💥 Posts scraping failed:', error.message);
    }
})();

module.exports = { scrapeInstagramPostsV2, formatPostsDataV2 };
