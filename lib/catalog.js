'use strict';
// Starter catalog: product shells without keys. Prices are placeholders in rupees; set your own in Admin -> Products.
// Provider names describe what the key is for. They do not imply an affiliation.
// [category, provider, title, description, price]
module.exports = [
  // VPN
  ['vpn', 'Private Internet Access', 'PIA VPN, 1 month', 'One Private Internet Access account for 1 month. Login details are delivered as the key.', 299],
  ['vpn', 'Private Internet Access', 'PIA VPN, 6 months', 'One Private Internet Access account for 6 months.', 1199],
  ['vpn', 'Private Internet Access', 'PIA VPN, 12 months', 'One Private Internet Access account for 12 months.', 1799],
  ['vpn', 'NordVPN', 'NordVPN, 1 month', 'NordVPN subscription for 1 month.', 449],
  ['vpn', 'NordVPN', 'NordVPN, 12 months', 'NordVPN subscription for 12 months.', 2999],
  ['vpn', 'ExpressVPN', 'ExpressVPN, 1 month', 'ExpressVPN subscription for 1 month.', 649],
  ['vpn', 'ExpressVPN', 'ExpressVPN, 12 months', 'ExpressVPN subscription for 12 months.', 4999],
  ['vpn', 'Surfshark', 'Surfshark VPN, 12 months', 'Surfshark subscription for 12 months.', 2299],
  ['vpn', 'ProtonVPN', 'ProtonVPN Plus, 1 month', 'ProtonVPN Plus plan for 1 month.', 499],
  ['vpn', 'CyberGhost', 'CyberGhost VPN, 12 months', 'CyberGhost subscription for 12 months.', 1999],
  ['vpn', 'Mullvad', 'Mullvad VPN, 1 month', 'Mullvad VPN account time for 1 month.', 499],
  ['vpn', 'IPVanish', 'IPVanish VPN, 12 months', 'IPVanish subscription for 12 months.', 1899],
  // Residential proxies
  ['residential', '711Proxy', '711Proxy Residential 1 GB', 'Rotating residential IPs in 190+ countries. HTTP and SOCKS5.', 199],
  ['residential', '711Proxy', '711Proxy Residential 10 GB', 'Rotating residential traffic pack with sticky sessions.', 1499],
  ['residential', 'PIA S5 Proxy', 'PIA S5 Proxy, 200 IPs', 'Residential SOCKS5 IP balance. Use the PIA S5 client to pick country and city.', 899],
  ['residential', 'PIA S5 Proxy', 'PIA S5 Proxy, 1000 IPs', 'Larger residential SOCKS5 IP balance.', 3699],
  ['residential', '922 S5 Proxy', '922 S5 Proxy, 200 IPs', 'Residential SOCKS5 IPs with city-level targeting.', 849],
  ['residential', 'ABCProxy', 'ABCProxy Residential 5 GB', 'Rotating residential traffic in 190+ locations.', 999],
  ['residential', 'LunaProxy', 'LunaProxy Residential 5 GB', 'Rotating residential traffic with API extraction.', 949],
  ['residential', 'IPIDEA', 'IPIDEA Residential 5 GB', 'Rotating residential IPs with country and city filters.', 1049],
  ['residential', 'Bright Data', 'Bright Data Residential 5 GB', 'Premium residential pool with country and city targeting.', 3299],
  ['residential', 'Oxylabs', 'Oxylabs Residential 2 GB', 'Large residential pool with city and ASN targeting.', 1599],
  ['residential', 'Decodo', 'Decodo Residential 2 GB', 'Rotating residential IPs with API access.', 749],
  ['residential', 'IPRoyal', 'IPRoyal Residential 5 GB', 'Pay-as-you-go residential traffic that does not expire.', 1299],
  ['residential', 'SOAX', 'SOAX Residential 3 GB', 'Residential pool with precise geo targeting.', 1349],
  ['residential', 'Proxy-Cheap', 'Proxy-Cheap Residential 5 GB', 'Budget rotating residential traffic.', 799],
  ['residential', 'ProxyEmpire', 'ProxyEmpire Residential 2 GB', 'Rotating residential IPs with rollover bandwidth.', 999],
  ['residential', 'PacketStream', 'PacketStream Residential 10 GB', 'Peer-to-peer residential traffic.', 899],
  ['residential', 'Infatica', 'Infatica Residential 3 GB', 'Rotating residential traffic pack.', 1199],
  // Datacenter
  ['datacenter', 'Webshare', 'Webshare Datacenter 100 proxies', 'Shared datacenter proxies with a rotating endpoint.', 449],
  ['datacenter', 'Webshare', 'Webshare Datacenter 1000 proxies', 'Large shared datacenter pool for high-volume jobs.', 2499],
  ['datacenter', 'Oxylabs', 'Oxylabs Datacenter 100 IPs, 30 days', 'Shared pool of 100 IPv4 addresses.', 799],
  ['datacenter', 'Proxy-Seller', 'Proxy-Seller Dedicated IPv4 x10', 'Ten dedicated IPv4 addresses for 30 days.', 1999],
  ['datacenter', 'Rayobyte', 'Rayobyte Datacenter x25, 30 days', 'Twenty-five dedicated datacenter IPs.', 1499],
  ['datacenter', 'Bright Data', 'Bright Data Datacenter x10, 30 days', 'Ten dedicated datacenter IPs.', 1299],
  // ISP / static
  ['isp', 'IPRoyal', 'IPRoyal Static ISP, 30 days', 'One static residential-ASN IP for 30 days.', 449],
  ['isp', 'NetNut', 'NetNut Static ISP x5', 'Five static ISP addresses in different subnets.', 1899],
  ['isp', 'Proxy-Seller', 'Proxy-Seller ISP x5, 30 days', 'Five static ISP proxies for 30 days.', 1599],
  ['isp', 'Webshare', 'Webshare Static Residential x10', 'Ten static residential proxies.', 1299],
  // Mobile
  ['mobile', 'SOAX', 'SOAX Mobile 3 GB', 'Carrier IPs with sticky sessions.', 1149],
  ['mobile', 'Proxy-Seller', 'Mobile 4G Dedicated Port, 7 days', 'One dedicated 4G port with IP rotation on demand.', 1299],
  ['mobile', 'IPRoyal', 'IPRoyal Mobile, 7 days', 'Dedicated mobile proxy with unlimited traffic for 7 days.', 1899],
  ['mobile', 'Bright Data', 'Bright Data Mobile 2 GB', 'Mobile carrier IPs across many countries.', 2499],
  // SOCKS5
  ['socks5', 'Proxy-Seller', 'SOCKS5 Private, 30 days', 'Private SOCKS5 with username and password auth.', 699],
  ['socks5', 'Rayobyte', 'Rayobyte SOCKS5 + API, 90 days', 'SOCKS5 access with REST API, 90 days.', 1799],
  ['socks5', '922 S5 Proxy', '922 S5 Proxy, 1000 IPs', 'Larger SOCKS5 residential IP balance.', 3499],
  // Other
  ['other', 'Geonode', 'Geonode Starter 500 MB', 'Small traffic pack for testing an integration.', 79],
];
